import { Body, Controller, ForbiddenException, Header, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Request } from "express";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { Logger } from "../../shared/libs/log4js/log4j.util";
import { ResultData } from "../../shared/utils/result";
import { ClientSessionService } from "./client-session.service";

export interface OidcActorBinding {
    serviceKey: string;
    realmKey: string;
    connectionKey: string;
    issuer: string;
}

const SERVICE_KEY_RE = /^[a-z][a-z0-9-]{0,49}$/;
const IDENTITY_KEY_RE = /^[a-z][a-z0-9_-]{0,63}$/;
const ALLOWED_BODY_KEYS = new Set(["token", "realmKey", "connectionKey", "issuer"]);
const MAX_BINDINGS = 64;

function validIssuer(value: unknown, allowLocalHttp: boolean): value is string {
    if (typeof value !== "string" || !value || value.length > 512) return false;
    if (/[\x00-\x20\x7f]/.test(value) || value.endsWith("/")) return false;
    try {
        const parsed = new URL(value);
        if (parsed.username || parsed.password || parsed.search || parsed.hash) return false;
        const canonical = parsed.origin + (parsed.pathname === "/" ? "" : parsed.pathname);
        if (canonical !== value) return false;
        if (parsed.protocol === "https:") return true;
        return allowLocalHttp && parsed.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    } catch {
        return false;
    }
}

/** Parse MOSAIC_OIDC_ACTOR_BINDINGS fail-closed: any malformed or duplicate rule disables all bindings. */
export function parseOidcActorBindings(raw: string | undefined, allowLocalHttp = false): OidcActorBinding[] {
    if (!raw || !raw.trim()) return [];
    try {
        const parsed: unknown = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length > MAX_BINDINGS) return [];
        const seen = new Set<string>();
        const bindings: OidcActorBinding[] = [];
        for (const entry of parsed) {
            if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
            const record = entry as Record<string, unknown>;
            const keys = Object.keys(record);
            if (keys.length !== 4 || !["serviceKey", "realmKey", "connectionKey", "issuer"].every(key => keys.includes(key))) return [];
            const { serviceKey, realmKey, connectionKey, issuer } = record;
            if (typeof serviceKey !== "string" || !SERVICE_KEY_RE.test(serviceKey)) return [];
            if (typeof realmKey !== "string" || !IDENTITY_KEY_RE.test(realmKey)) return [];
            if (typeof connectionKey !== "string" || !IDENTITY_KEY_RE.test(connectionKey)) return [];
            if (!validIssuer(issuer, allowLocalHttp)) return [];
            const uniqueKey = `${serviceKey}\0${realmKey}\0${connectionKey}`;
            if (seen.has(uniqueKey)) return [];
            seen.add(uniqueKey);
            bindings.push({ serviceKey, realmKey, connectionKey, issuer });
        }
        return bindings;
    } catch {
        return [];
    }
}

@Controller("auth")
@UseGuards(ServiceGrantGuard)
export class OidcActorController {
    constructor(private readonly config: ConfigService, private readonly sessions: ClientSessionService) {}

    @Post("internal-oidc-actor")
    @HttpCode(200)
    @Header("Cache-Control", "no-store")
    @ServiceAuth()
    @RequireGrant("auth:oidc-actor:read")
    async read(
        @Req() request: Request & { service?: { key: string } },
        @Body() body?: Record<string, unknown>,
    ) {
        const serviceKey = request.service?.key;
        if (!serviceKey || request.get("x-mosaic-audience") !== "mosaic-internal") {
            throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");
        }
        const payload = body === undefined || body === null ? {} : body;
        if (typeof payload !== "object" || Array.isArray(payload) ||
            Object.keys(payload).some(key => !ALLOWED_BODY_KEYS.has(key))) {
            throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");
        }
        const rawToken = payload.token !== undefined ? payload.token : request.cookies?.clientAccessToken;
        if (typeof rawToken !== "string" || !rawToken || rawToken.length > 4096) {
            throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");
        }
        const allowLocalHttp = this.config.get<string>("NODE_ENV") !== "production";
        const rawBindings = this.config.get<string>("MOSAIC_OIDC_ACTOR_BINDINGS");
        const parsedBindings = parseOidcActorBindings(rawBindings, allowLocalHttp);
        if (rawBindings && rawBindings.trim() && parsedBindings.length === 0) {
            Logger.warn("MOSAIC_OIDC_ACTOR_BINDINGS is invalid or empty; rejecting request fail-closed", "OidcActorController");
        }
        const allowed = parsedBindings.filter(item => item.serviceKey === serviceKey);
        if (!allowed.length) throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");

        const hasSelector = payload.realmKey !== undefined || payload.connectionKey !== undefined || payload.issuer !== undefined;
        let target: OidcActorBinding | undefined;
        if (hasSelector) {
            if (typeof payload.realmKey !== "string" || typeof payload.connectionKey !== "string" || typeof payload.issuer !== "string") {
                throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");
            }
            target = allowed.find(item =>
                item.realmKey === payload.realmKey &&
                item.connectionKey === payload.connectionKey &&
                item.issuer === payload.issuer,
            );
        } else if (allowed.length === 1) {
            target = allowed[0];
        }
        if (!target) throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");

        const actor = await this.sessions.readVerifiedOidcActor(rawToken, {
            realmKey: target.realmKey,
            connectionKey: target.connectionKey,
            issuer: target.issuer,
        });
        if (!actor) throw new ForbiddenException("OIDC_ACTOR_UNAVAILABLE");
        return ResultData.ok(actor);
    }
}
