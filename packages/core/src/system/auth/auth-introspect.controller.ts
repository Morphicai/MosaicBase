import { InjectConnection } from "@nestjs/typeorm";
import type { Connection } from "typeorm";
import { AuthApplicationEntity } from "../client-auth/entities/auth-application.entity";
import { AuthRealmEntity } from "../client-auth/entities/auth-realm.entity";
import { canOpenEmbed } from "./embed-permissions";
import { Body, Controller, ForbiddenException, HttpException, HttpStatus, Post, Req, UseGuards } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthService } from "./auth.service";
import { UserService } from "../user/user.service";
import { ClientUserService } from "../../business/client-user/client-user.service";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { DEFAULT_TRUST_LEVEL } from "../service-ops/service-trust.constants";
import { ServiceTokenService } from "./service-token.service";
import { ServiceAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireGrant } from "../../shared/decorators/require-grant.decorator";
import { ServiceGrantGuard } from "../../shared/guards/service-grant.guard";

/**
 * Token 自省（RFC 7662 的极简子集）。
 * 给"别的团队自己的后端"用：他们拿到用户请求里的 token,想知道这是谁、有什么权限,
 * 又不能把 JWT 密钥发出去——密钥出了边界就等于交出签发权。所以密钥留在这,
 * 翻译服务开在这。
 *
 * 匿名可调是想清楚的:token 本身就是秘密,能递 token 进来的人本来就能直接冒充
 * 该用户调业务接口,introspect 不放大任何权限。service token 仍然只返回已登记
 * 服务的最小身份,不返回平台内部配置。防滥用靠 IP 限频。
 */
const INTROSPECT_LIMIT_PER_MINUTE = 60;
const buckets = new Map<string, { windowStart: number; count: number }>();
function checkRate(ip: string): boolean {
    const now = Date.now();
    const b = buckets.get(ip);
    if (!b || now - b.windowStart >= 60000) {
        buckets.set(ip, { windowStart: now, count: 1 });
        return true;
    }
    b.count += 1;
    return b.count <= INTROSPECT_LIMIT_PER_MINUTE;
}

@ApiTags("认证")
@AnonymousAuth("external")
@Controller("auth")
export class AuthIntrospectController {
    constructor(
        private readonly authService: AuthService,
        private readonly userService: UserService,
        private readonly clientUserService: ClientUserService,
        private readonly serviceTokenService: ServiceTokenService,
        private readonly serviceRegistry: ServiceRegistryService,
        @InjectConnection() private readonly database?: Connection,
    ) {}

    @Post("introspect")
    @ApiOperation({ summary: "Token 自省：验证 token 并返回用户与权限" })
    async introspect(
        @Body() body: { token?: string; type?: string; audience?: string },
        @Req() req: Request,
    ): Promise<ResultData> {
        return this.performIntrospection(body, req);
    }

    /**
     * 新的内部入口：调用方必须先证明自己是已登记服务，并持有 auth:introspect
     * grant。旧匿名入口保留为迁移兼容，不允许新的平台内部代码继续使用。
     */
    @Post("internal-introspect")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    @ApiOperation({ summary: "内部 Token 自省（需要服务身份与 auth:introspect grant）" })
    async internalIntrospect(
        @Body() body: { token?: string; type?: string; audience?: string },
        @Req() req: Request,
    ): Promise<ResultData> {
        return this.performIntrospection(body, req);
    }

    @Post("internal-commerce-draft-authorization")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commerceDraftAuthorization(
        @Body() body: { serviceKey?: string; businessPricing?: boolean },
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        if (typeof body?.serviceKey !== "string" || !/^[a-z][a-z0-9-]{0,49}$/.test(body.serviceKey) ||
            typeof body.businessPricing !== "boolean") {
            throw new HttpException("Invalid draft authorization request", HttpStatus.BAD_REQUEST);
        }
        const service = await this.serviceRegistry.getByKey(body.serviceKey);
        const grants = service?.grants ?? [];
        return ResultData.ok({
            authorized: !!service && service.enabled !== false && grants.includes("commerce:transaction:prepare") &&
                (!body.businessPricing || grants.includes("commerce:transaction:price")),
        });
    }

    @Post("internal-commerce-app-binding")
    @ServiceAuth()
    @RequireGrant("auth:introspect")
    @UseGuards(ServiceGrantGuard)
    async commerceAppBinding(
        @Body() input: { applicationKey: string; realmKey: string; shopScope: string; shopPath: string; serviceKeys: string[]; publicOrigin: string },
        @Req() req: Request & { service?: { key: string } },
    ): Promise<ResultData> {
        if (req.service?.key !== "order-service") throw new ForbiddenException("Commerce service required");
        const { applicationKey, realmKey, shopScope, shopPath, serviceKeys, publicOrigin } = input ?? {};
        if (![applicationKey, realmKey, shopScope].every(value => typeof value === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(value)) ||
            typeof shopPath !== "string" || !/^\/[a-z][a-z0-9-]{0,49}$/.test(shopPath) ||
            !Array.isArray(serviceKeys) || serviceKeys.length > 100 ||
            !serviceKeys.every(value => typeof value === "string" && /^[a-z][a-z0-9-]{0,49}$/.test(value))) {
            throw new HttpException("Invalid Commerce binding", HttpStatus.BAD_REQUEST);
        }
        const [application, realm, zone] = await Promise.all([
            this.database!.getRepository(AuthApplicationEntity).findOne({ applicationKey, enabled: true }),
            this.database!.getRepository(AuthRealmEntity).findOne({ applicationKey, realmKey, enabled: true }),
            this.serviceRegistry.matchZonePage(shopPath),
        ]);
        const portal = process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.MOSAIC_AUTH_PUBLIC_ORIGIN;
        const services = await Promise.all(serviceKeys.map(key => this.serviceRegistry.getByKey(key)));
        return ResultData.ok({ authorized: !!application && application.sessionIssuerRef === "client-session" && !!realm &&
            !!zone && zone !== "disabled" && zone.serviceKey === "order-service" && zone.basePath === "/storefront" &&
            zone.mountRoot === shopPath && (zone.scope || shopPath.slice(1)) === shopScope &&
            !!portal && new URL(portal).origin === publicOrigin && services.every(service => !!service && service.enabled !== false) });
    }

    private async performIntrospection(
        body: { token?: string; type?: string; audience?: string },
        req: Request,
    ): Promise<ResultData> {
        const ip = req.ip || "unknown";
        if (!checkRate(ip)) {
            throw new HttpException("操作太频繁，请稍后再试", HttpStatus.TOO_MANY_REQUESTS);
        }

        const token = String(body?.token ?? "").trim();
        const type = body?.type === "service" ? "service" : body?.type === "client" ? "client" : "admin";
        // 无效 token 一律 { active: false },HTTP 200。不区分过期/篡改/格式错——
        // 那些区分只对探测者有用,对合法调用方没用
        const inactive = ResultData.ok({ active: false });
        if (!token || token.length > 2048) return inactive;

        if (type === "service") {
            const audience = body?.audience ? String(body.audience) : undefined;
            const payload = this.serviceTokenService.verify(token, audience);
            if (!payload) return inactive;
            const service = await this.serviceRegistry.getByKey(payload.sub);
            if (!service || service.enabled === false) return inactive;
            // grants 每次自省都从目录现读,不写进 token:调整授权后立即生效,
            // 不必等旧 token 过期,也不需要服务重启
            return ResultData.ok({
                active: true,
                type: "service",
                service: {
                    key: service.key,
                    name: service.name,
                    trustLevel: service.trustLevel ?? DEFAULT_TRUST_LEVEL,
                    grants: Array.isArray(service.grants) ? service.grants : [],
                },
            });
        }

        if (type === "client") {
            const user = await this.clientUserService.verifyToken(token);
            if (!user) return inactive;
            return ResultData.ok({
                active: true,
                type: "client",
                user: {
                    id: user.userId,
                    username: user.username,
                    nickname: user.nickname,
                    email: user.email,
                },
            });
        }

        // admin 分支。verifyToken 名不副实:它返回的是整个 jwt payload,不是 id
        const payload = await this.userService.verifyToken(token);
        if (!payload?.id) return inactive;
        try {
            const user = await this.authService.validateUser({ id: String(payload.id) });
            if (!user) return inactive;
            const embed = payload.mosaicEmbed;
            if (!embed && body.audience && body.audience !== "admin") return inactive;
            let trustLevel: string | undefined;
            if (embed) {
                if (body.audience !== embed.serviceKey || ((req as any).serviceIdentity?.key && (req as any).serviceIdentity.key !== embed.serviceKey)) return inactive;
                const owner = await this.serviceRegistry.getRawByKey(embed.ownerKey);
                if (!owner || owner.scope !== embed.scope || !canOpenEmbed(owner, user)) return inactive;
                trustLevel = owner.trustLevel;
                const target = await this.serviceRegistry.resolveGatewayTarget(embed.scope, "admin");
                if (!target || target.serviceKey !== embed.serviceKey) return inactive;
            }


            return ResultData.ok({
                active: true,
                type: "admin",
                tokenFamily: embed ? "admin-embed" : "admin",
                audience: payload.aud,
                expiresAt: payload.exp,
                ...(embed ? { embed: { ...embed, trustLevel } } : {}),
                user: {
                    id: user.id,
                    account: user.account,
                    fullName: user.fullName,
                    email: user.email,
                    type: user.type,
                },
                perms: Array.isArray(user.perms) ? user.perms : [],
            });
        } catch {
            // 用户已删/已禁,对外同样只是 inactive
            return inactive;
        }
    }
}
