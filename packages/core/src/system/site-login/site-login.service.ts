import { Body, Controller, ForbiddenException, Injectable, Post, Req, UseGuards } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import { rebasePortalPath } from "@mosaic-base/common";
import { Request, Response } from "express";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";
import { ResultData } from "../../shared/utils/result";
import { AuthStateStoreService } from "../client-auth/auth-state-store.service";
import { ClientSessionService } from "../client-auth/client-session.service";
import { pageMountContract, PortalDomainService } from "../service-ops/portal-domain.service";
import { portalRequestPath } from "../service-ops/portal-domain-routing";
import { SiteIdentityRegistration, allowedSiteApi, matchesSiteApiRoute } from "../service-ops/portal-site-identity";
import type { GatewayRouteMatch, GatewayService } from "../gateway/gateway.service";
import { SiteIssuer, ISSUER_PATH } from "./site-issuer";

type Registration = SiteIdentityRegistration;
type Intent = {
    clientId: string; origin: string; zoneKey: string; original: string; query: string;
    verifier: string; nonce: string; browser: string; prefix: string; hash: string;
};
type RestoreIntent = { origin: string; clientId: string; browser: string; generation: string | null };
type CenterProof = { center: string; accountId: string };
type Session = { clientId: string; center: string; expires: number; userId: string; generation?: string | null };
type Receipt = { audience: string; method: string; path: string; origin: string; session: string; appKey: string };
const SESSION = "__Host-mosaic-site";
const RESTORED_SESSION = "__Host-mosaic-site-restored";
const GENERATION = "__Host-mosaic-site-generation";
const SESSION_COOKIES = [SESSION, RESTORED_SESSION] as const;
const CENTER = "__Host-mosaic-center";
const FLOW = "__Host-mosaic-flow-";
const RESTORE = "__Host-mosaic-restore-";
const SIGNED_OUT = "__Host-mosaic-site-signed-out";
const RESTORE_TTL = 60;
const RESTORE_HEADER = "x-mosaic-site-restore";
const RESTORE_CENTER = ISSUER_PATH + "/restore";
const RESTORE_SITE = "/api/auth/session/restore";
const options = { secure: true, sameSite: "lax" as const, httpOnly: true, path: "/" };
const random = () => randomBytes(32).toString("base64url");
const challenge = (value: string) => createHash("sha256").update(value).digest("base64url");
const validId = (id?: string) => !!id && /^[A-Za-z0-9_-]{43}$/.test(id);
function cookie(req: Request, key: string) {
    return req.headers.cookie?.split(";").map(part => part.trim()).find(part => part.startsWith(key + "="))?.slice(key.length + 1);
}
function reject(res: Response, status = 403) {
    res.status(status).type("text/plain").send(status === 401 ? "Sign in required" : "Site authorization unavailable");
    return true;
}
function sameSite(req: Request, origin: string) {
    return req.get("origin") === origin && (req.get("sec-fetch-site") === "same-origin" || req.get("x-mosaic-site") === "1");
}

@Injectable()
export class SiteLoginService {
    private issuer?: SiteIssuer;
    constructor(private readonly domains: PortalDomainService, private readonly state: AuthStateStoreService,
        private readonly sessions: ClientSessionService) {}

    private center() {
        return this.issuer ??= new SiteIssuer(this.domains.primaryOrigin()!, this.state);
    }

    async protocol(req: Request, res: Response, origin: string | null) {
        const path = req.path;
        if (path === ISSUER_PATH || path.startsWith(ISSUER_PATH + "/")) {
            if (origin || !this.sessions.siteLoginEnabled()) return reject(res, 404);
            res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" });
            if (path === RESTORE_CENTER) return this.approveRestore(req, res);
            const op = this.center();
            if (req.method === "GET" && /^\/api\/site-oidc\/interaction\/[\w-]+$/.test(path)) {
                const registration = await op.provider.interactionDetails(req, res);
                const state = String(registration.params.state);
                const flow = validId(state) && await this.state.getTransaction<Intent>("site:flow:" + state);
                if (!flow || registration.uid !== path.split("/").pop()) return reject(res);
                const site = await this.domains.siteIdentity(flow.origin);
                if (!site || site.clientId !== flow.clientId || registration.params.client_id !== site.clientId ||
                    registration.params.redirect_uri !== site.redirectUri || registration.params.nonce !== flow.nonce ||
                    registration.params.code_challenge !== challenge(flow.verifier)) return reject(res);
                const center = cookie(req, CENTER);
                const login = await this.sessions.centerSession(center);
                if (!login || login.realm !== site.realmKey) {
                    if (!await this.state.claimTransaction("site:prompt:" + state, 600)) return reject(res, 401);
                    const search = new URLSearchParams({ application: site.applicationKey, realm: site.realmKey, redirect: path });
                    res.redirect(303, "/auth?" + search);
                    return true;
                }
                const accountId = String(login.user.userId);
                if (!await this.state.putTransaction("site:authenticated:" + state, { center, accountId }, 600)) return reject(res);
                const grant = new op.provider.Grant({ accountId, clientId: site.clientId });
                grant.addOIDCScope("openid");
                const grantId = await grant.save();
                await op.provider.interactionFinished(req, res, { login: { accountId, remember: false }, consent: { grantId } });
                return true;
            }
            if (req.method === "GET" && path === ISSUER_PATH + "/auth") {
                const state = String(req.query.state || "");
                const flow = validId(state) && await this.state.getTransaction<Intent>("site:flow:" + state);
                if (!flow || !await this.state.claimTransaction("site:start:" + state, 600)) return reject(res);
                const site = await this.domains.siteIdentity(flow.origin);
                if (!site || flow.clientId !== site.clientId || req.originalUrl !== this.authorize(site, state, flow))
                    return reject(res);
            } else if (!(req.method === "GET" && /^\/api\/site-oidc\/auth\/[\w-]+$/.test(path)) &&
                !(req.method === "POST" && path === ISSUER_PATH + "/token" &&
                ["127.0.0.1", "::ffff:127.0.0.1", "::1"].includes(req.socket.remoteAddress || ""))) return reject(res, 404);
            await op.serve(req, res);
            return true;
        }
        if (!origin || !["/auth/site/login", "/auth/site/callback", "/api/auth/session", "/api/auth/session/refresh",
            "/api/auth/session/logout", "/api/auth/session/logout-all", RESTORE_SITE].includes(path)) return false;
        res.set({ "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY" });
        const site = this.sessions.siteLoginEnabled() && await this.domains.siteIdentity(origin);
        if (!site) return reject(res, 404);
        if (req.method === "GET" && path === "/auth/site/login") return this.start(req, res, origin, site);
        if (req.method === "GET" && path === "/auth/site/callback") return this.complete(req, res, origin, site);
        if (path === RESTORE_SITE) return this.restore(req, res, origin, site);
        const logout = path === "/api/auth/session/logout" || path === "/api/auth/session/logout-all";
        const active = logout ? null : await this.currentSession(req, site);
        if (req.method === "GET" && path === "/api/auth/session") {
            res.json(ResultData.ok(active ? {
                authenticated: true, user: await this.sessions.publicProfile(active.login.user), realmKey: site.realmKey,
            } : { authenticated: false, user: null, realmKey: null }));
            return true;
        }
        if (req.method !== "POST" || !sameSite(req, origin)) return reject(res);
        if (path === "/api/auth/session/refresh") {
            if (!active) return reject(res, 401);
            this.renew(res, active.handle, active.session, active.name);
        } else if (logout) {
            for (const name of SESSION_COOKIES) {
                const handle = cookie(req, name);
                const session = validId(handle) && await this.state.getTransaction<Session>("site:session:" + handle);
                if (session && session.clientId === site.clientId && session.expires > Date.now()) {
                    if (path.endsWith("logout-all") &&
                        (name === SESSION || session.generation === (cookie(req, GENERATION) ?? null)))
                        await this.sessions.revokeCenter(session.center);
                    await this.state.discardTransaction("site:session:" + handle);
                }
                res.clearCookie(name, options);
            }
            // A background exchange already in flight may deliver a cookie after logout.
            // The independent marker also blocks that late session on subsequent requests.
            res.cookie(SIGNED_OUT, "1", { ...options, maxAge: 400 * 86400_000 });
        } else return reject(res, 405);
        res.json(ResultData.ok(null));
        return true;
    }

    private async approveRestore(req: Request, res: Response) {
        res.vary("Origin").vary("Sec-Fetch-Site").vary("Access-Control-Request-Method").vary("Access-Control-Request-Headers");
        const origin = req.get("origin");
        if (!origin || origin === this.domains.primaryOrigin() || req.get("sec-fetch-site") !== "same-site")
            return reject(res);
        if (req.method !== "OPTIONS" && req.method !== "POST") return reject(res, 405);
        const site = await this.domains.siteIdentity(origin);
        if (!site) return reject(res);
        res.set({ "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Credentials": "true" });
        if (req.method === "OPTIONS") {
            if (req.get("access-control-request-method") !== "POST" ||
                req.get("access-control-request-headers")?.toLowerCase() !== RESTORE_HEADER) return reject(res);
            res.set({ "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": RESTORE_HEADER }).status(204).end();
            return true;
        }
        const id = req.get(RESTORE_HEADER);
        const flow = validId(id) && await this.state.getTransaction<RestoreIntent>("site:restore:" + id);
        if (!flow || flow.origin !== origin || flow.clientId !== site.clientId) return reject(res);
        const center = cookie(req, CENTER);
        const login = await this.sessions.centerSession(center);
        if (!center || !login || login.realm !== site.realmKey) return reject(res, 401);
        const proof: CenterProof = { center, accountId: String(login.user.userId) };
        if (!await this.state.putTransaction("site:restore-proof:" + id, proof, RESTORE_TTL)) return reject(res);
        res.status(204).end();
        return true;
    }

    private async restore(req: Request, res: Response, origin: string, site: Registration) {
        if (req.method !== "POST" || !sameSite(req, origin)) return reject(res);
        if (cookie(req, SIGNED_OUT) || await this.currentSession(req, site)) {
            res.status(204).end();
            return true;
        }
        const id = req.get(RESTORE_HEADER);
        const generation = cookie(req, GENERATION) ?? null;
        if (id === undefined) {
            const flow = random(), browser = random(), center = this.domains.primaryOrigin();
            if (!center || !await this.state.putTransaction("site:restore:" + flow,
                { origin, clientId: site.clientId, browser: challenge(browser), generation }, RESTORE_TTL)) return reject(res);
            res.cookie(RESTORE + flow, browser, { ...options, maxAge: RESTORE_TTL * 1000 });
            res.json(ResultData.ok({ flow, center }));
            return true;
        }
        if (!validId(id)) return reject(res);
        const browser = cookie(req, RESTORE + id);
        const key = "site:restore:" + id;
        const flow = validId(browser) && await this.state.getTransaction<RestoreIntent>(key);
        if (!flow || challenge(browser) !== flow.browser || flow.origin !== origin || flow.clientId !== site.clientId ||
            flow.generation !== generation)
            return reject(res);
        const stored = await this.state.consumeTransaction<RestoreIntent>(key);
        if (!stored) return reject(res);
        const proof = await this.state.consumeTransaction<CenterProof>("site:restore-proof:" + id);
        res.clearCookie(RESTORE + id, options);
        if (!proof) return reject(res);
        const login = await this.sessions.centerSession(proof.center);
        if (!login || login.realm !== site.realmKey || String(login.user.userId) !== proof.accountId ||
            (await this.domains.siteIdentity(origin))?.clientId !== site.clientId) return reject(res);
        if (!await this.issue(res, site, proof.center, proof.accountId, generation)) return reject(res);
        res.status(204).end();
        return true;
    }

    private authorize(site: Registration, state: string, flow: Intent) {
        return ISSUER_PATH + "/auth?" + new URLSearchParams({ client_id: site.clientId, redirect_uri: site.redirectUri,
            response_type: "code", scope: "openid", state, nonce: flow.nonce, prompt: "login",
            code_challenge: challenge(flow.verifier), code_challenge_method: "S256" });
    }

    private async start(req: Request, res: Response, origin: string, site: Registration) {
        const back = req.query.returnTo ?? "/";
        if (typeof back !== "string" || back.length > 1800 || /[\\\x00-\x1f]/.test(back)) return reject(res, 400);
        const [target, hash = "", extra] = back.split("#");
        const parsed = portalRequestPath(target);
        if (!parsed || parsed.reserved || extra !== undefined || !/^[\w-]{0,96}$/.test(hash)) return reject(res, 400);
        const params = new URLSearchParams(parsed.search);
        for (const [key, value] of params) {
            if (!["app", "product", "page", "lang", "paddleCheckout"].includes(key) || !/^[\w-]{1,128}$/.test(value) ||
                params.getAll(key).length !== 1 || key === "app" && site.api && value !== site.api.appKey) return reject(res, 400);
        }
        const route = await this.domains.route(origin, target, "GET");
        if (route.kind !== "zone" || route.mount.kind !== "page") return reject(res, 403);
        const state = random(), browser = random();
        const flow: Intent = { clientId: site.clientId, origin, zoneKey: route.mount.zoneKey,
            original: route.route.mountRoot + (route.route.rest === "/" ? "" : route.route.rest) || "/",
            query: parsed.search, hash, prefix: route.mount.path, verifier: random(), nonce: random(), browser: challenge(browser) };
        await this.center().register(site);
        if (!await this.state.putTransaction("site:flow:" + state, flow, 600)) return reject(res);
        res.cookie(FLOW + state, browser, { ...options, maxAge: 600_000 });
        res.redirect(303, this.domains.primaryOrigin() + this.authorize(site, state, flow));
        return true;
    }

    private async complete(req: Request, res: Response, origin: string, site: Registration) {
        const { code, state, iss } = req.query;
        if (typeof state !== "string" || !validId(state) || typeof code !== "string" || !code ||
            iss !== undefined && iss !== this.center().issuer) return reject(res);
        const browser = cookie(req, FLOW + state);
        const key = "site:flow:" + state;
        const candidate = validId(browser) && await this.state.getTransaction<Intent>(key);
        if (!candidate || challenge(browser) !== candidate.browser || candidate.origin !== origin ||
            candidate.clientId !== site.clientId) return reject(res);
        const flow = await this.state.consumeTransaction<Intent>(key);
        const proof = await this.state.consumeTransaction<CenterProof>("site:authenticated:" + state);
        res.clearCookie(FLOW + state, options);
        if (!flow || !proof) return reject(res);
        const subject = await this.center().exchange(req.socket.localPort, site, code, flow.verifier, flow.nonce);
        const login = await this.sessions.centerSession(proof.center);
        if (!subject || subject !== proof.accountId || !login || login.realm !== site.realmKey ||
            String(login.user.userId) !== subject) return reject(res);
        const current = await this.domains.siteContext(origin);
        if (!current || current.registration.clientId !== site.clientId) return reject(res);
        const mounts = current.mounts.filter(m => m.zoneKey === flow.zoneKey);
        const mount = mounts.find(m => m.path === flow.prefix) ?? (mounts.length === 1 ? mounts[0] : null);
        if (!mount) return reject(res);
        const localPath = rebasePortalPath(flow.original, mount.targetPrefix ?? mount.path, "/");
        if (!localPath) return reject(res);
        const [href] = await this.domains.pageLinks([{ kind: "current", path: localPath }], {
            kind: "mount", origin, prefix: mount.path, zoneKey: mount.zoneKey, contract: pageMountContract(mount),
        });
        if (!href) return reject(res);
        const dest = new URL(href);
        const again = await this.domains.route(origin, dest.pathname + flow.query, "GET");
        if (again.kind !== "zone" || again.mount.path !== mount.path || again.mount.zoneKey !== flow.zoneKey) return reject(res);
        if (!await this.issue(res, site, proof.center, subject)) return reject(res);
        // Retire background sessions minted before this deliberate account choice.
        res.cookie(GENERATION, random(), { ...options, maxAge: 400 * 86400_000 });
        res.clearCookie(SIGNED_OUT, options);
        res.clearCookie(RESTORED_SESSION, options);
        res.redirect(303, href + flow.query + (flow.hash ? "#" + flow.hash : ""));
        return true;
    }

    private async issue(res: Response, site: Registration, center: string, userId: string, generation?: string | null) {
        const handle = random();
        const session: Session = { clientId: site.clientId, center, userId, generation, expires: Date.now() + 7 * 86400_000 };
        if (!await this.state.putTransaction("site:session:" + handle, session, 7 * 86400)) return false;
        this.renew(res, handle, session, generation === undefined ? SESSION : RESTORED_SESSION);
        return true;
    }

    private renew(res: Response, handle: string, session: Session, name: string) {
        res.cookie(name, handle, { ...options, maxAge: Math.min(2 * 3600_000, session.expires - Date.now()) });
    }

    private async currentSession(req: Request, site: Registration) {
        if (cookie(req, SIGNED_OUT)) return null;
        // An interactive login takes priority over an overlapping background exchange.
        for (const name of SESSION_COOKIES) {
            const handle = cookie(req, name);
            const active = handle && await this.active(handle, site);
            if (active && (name === SESSION || active.session.generation === (cookie(req, GENERATION) ?? null)))
                return { ...active, handle, name };
        }
        return null;
    }

    private async active(handle: string | undefined, site: Registration) {
        if (!validId(handle)) return null;
        const session = await this.state.getTransaction<Session>("site:session:" + handle);
        if (!session || session.expires <= Date.now() || session.clientId !== site.clientId) return null;
        const login = await this.sessions.centerSession(session.center);
        return login && String(login.user.userId) === session.userId && login.realm === site.realmKey ? { login, session } : null;
    }

    async authorizeApi(req: Request, res: Response, origin: string, gateway: GatewayService) {
        if (!this.sessions.siteLoginEnabled() || !req.path.startsWith("/api/")) return;
        const parsed = gateway.parse(req.originalUrl);
        if (parsed?.plane !== "publicApi") return;
        const info = await this.domains.siteContext(origin);
        const api = info?.registration.api;
        if (!api || parsed.scope !== api.scope) return;
        const protectedOperation = allowedSiteApi(api, req.method, req.path);
        if (!protectedOperation) {
            if (matchesSiteApiRoute(api, req.method, req.path)) return reject(res);
            if (!((req.method === "GET" || req.method === "HEAD") && info.publicReads.includes(req.path))) return;
        }
        const mount = info.mounts.find(m => m.zoneKey === api.zoneKey && m.path === api.prefix);
        if (!mount) return reject(res);
        if (!protectedOperation) {
            // Only expose the approved site scope. A public catalog read carries no buyer receipt.
            const mapped = await gateway.resolvePortal(origin, req.originalUrl, req.method);
            if (mapped.kind !== "proxy" || mapped.route.plane !== "publicApi") return reject(res, 404);
            gateway.bindSite(mapped.route, this.context(info.registration, origin, mount.path));
            return mapped.route;
        }
        if (req.method !== "GET" && !sameSite(req, origin)) return reject(res);
        const active = await this.currentSession(req, info.registration);
        if (!active) return reject(res, 401);
        const route = await gateway.resolve(req.originalUrl);
        if (!route || "kind" in route || route.plane !== "publicApi") return reject(res, 404);
        const receipt: Receipt = { audience: route.serviceKey, method: req.method, path: route.localPath, appKey: api.appKey,
            origin, session: active.handle };
        const ref = random();
        if (!await this.state.putTransaction("site:request:" + ref, receipt, 30)) return reject(res);
        gateway.bindSite(route, { ...this.context(info.registration, origin, mount.path), ref, method: req.method, path: route.localPath });
        this.renew(res, active.handle, active.session, active.name);
        return route;
    }

    private context(site: Registration, origin: string, prefix: string) {
        return { origin, prefix, clientId: site.clientId, version: site.version,
            applicationKey: site.applicationKey, realmKey: site.realmKey, appKey: site.api?.appKey,
            resourceKey: site.api?.resourceKey, resourceKeys: site.api?.resourceKeys,
            ...(site.api?.allow ? { allow: site.api.allow } : {}),
            ...(site.api?.checkoutKinds ? { checkoutKinds: site.api.checkoutKinds } : {}),
            ...(site.api?.checkoutDelegation ? { checkoutDelegation: site.api.checkoutDelegation } : {}) };
    }

    async page(req: Request, res: Response, route: GatewayRouteMatch, origin: string, gateway: GatewayService) {
        if (!this.sessions.siteLoginEnabled() || !route.mappedPage || !route.portal) return;
        const site = await this.domains.siteIdentity(origin);
        if (!site) return;
        route.portal.sessionRealm = site.realmKey;
        // Public documents do not require a live login store. API checks remain mandatory.
        const active = await this.currentSession(req, site).catch(() => null);
        if (active) this.renew(res, active.handle, active.session, active.name);
        if (site.api && route.portal.zoneKey === site.api.zoneKey && (route.portal.prefix || "/") === site.api.prefix)
            gateway.bindSite(route, this.context(site, origin, route.portal.prefix || "/"));
    }

    async introspect(input: Partial<Receipt> & { ref?: string }, audience: string) {
        if (!validId(input?.ref)) return null;
        const key = "site:request:" + input.ref;
        const receipt = await this.state.getTransaction<Receipt>(key);
        if (!receipt || receipt.audience !== audience || receipt.method !== input.method || receipt.path !== input.path ||
            !await this.state.consumeTransaction(key)) return null;
        const site = await this.domains.siteIdentity(receipt.origin);
        if (site?.api?.appKey !== receipt.appKey) return null;
        const active = await this.active(receipt.session, site);
        return active && { userId: active.session.userId, realmKey: site.realmKey, appKey: receipt.appKey, origin: receipt.origin };
    }
}

@Controller("auth")
export class SiteSessionController {
    constructor(private readonly service: SiteLoginService) {}

    @Post("internal-site-session")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async session(@Body() body: { ref: string; method: string; path: string }, @Req() req: Request & { service?: { key: string } }) {
        if (!req.service?.key) throw new ForbiddenException();
        return ResultData.ok(await this.service.introspect(body, req.service.key));
    }
}
