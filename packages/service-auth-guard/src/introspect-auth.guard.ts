import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { Request } from "express";
import { IntrospectResult, MosaicServerSdk, GatewayPlane, verifyGatewayContext } from "@mosaic-base/server-sdk";
import { matches } from "@mosaic-base/permission";

// 与 mosaic-core 的 UserType.SUPER_ADMIN 取值对齐(introspect 透传的就是这个数字)
const SUPER_ADMIN_TYPE = 0;

/**
 * 各业务微服务本地鉴权装饰器读取到的 metadata key 集合。
 *
 * 三服务的 `auth.decorators.ts` 逐字节相同（本包新建时核实过），但那份文件
 * 刻意不抽共享包（见各服务 `auth.decorators.ts` 头注释："两边各自演进,不该被
 * 一个共享包锁死"），本 Guard 尊重这个既有决策，不去读某个服务的固定 key 字符串，
 * 而是由调用方在实例化时把自己的 key 集合传进来。
 */
export interface AuthDecoratorKeys {
    allowAnonymous: string;
    clientUserAuth: string;
    permCode: string;
    permResource: string;
    allowNoPerm: string;
    superAdmin: string;
    serviceAuth: string;
    requiredGrant: string;
}

export interface IntrospectAuthGuardOptions {
    /** 当前服务的 key（如 "order-service"），用于 Gateway audience 校验和日志。 */
    serviceKey: string;
    /** 各服务本地 auth.decorators.ts 导出的 metadata key 集合。 */
    decoratorKeys: AuthDecoratorKeys;
    /** mosaic-core 的 base URL，默认读 MOSAIC_API_URL 环境变量。 */
    apiBaseUrl?: string;
    /** 当前服务的派生 service token 密钥；用于受保护的 internal introspect。 */
    serviceIdentitySecret?: string;
    serviceTokenSecret?: string;
    /** introspect 结果缓存 TTL(ms)。权限撤销需要立即生效场景下应设为 0。默认 0。 */
    cacheTtlMs?: number;
    /** introspect 请求超时(ms)，默认 5000。 */
    timeoutMs?: number;
    /** Verify the platform session cookie when the resource also needs the buyer Realm. */
    requireClientRealm?: boolean;
}

/**
 * 微服务的全局鉴权守卫。UnifiedAuthGuard 依赖 mosaic-core 本地的
 * UserService/AuthService/ClientUserService(直接查库拿 JWT payload、查 perms)——
 * 这些依赖搬不出来,搬了等于把整个用户体系也复制一份,数据双写风险巨大。
 * 这里通过 @mosaic-base/server-sdk 调平台 introspect：token 换身份的活交给 mosaic-core，
 * fail-closed 的判定逻辑(没声明权限语义就拒绝)在本地复刻,和主服务保持同一套心智模型。
 *
 * 提取自 order-service/partner-service/marketing-service 三份逐字节相同的实现——
 * 三份手工同步时曾经把 serviceKey 兜底默认值错写成别的服务名（因为环境变量始终配置
 * 正确，这个 bug 从未真正触发），这正是复制粘贴维护三份同一逻辑的真实代价。
 */
@Injectable()
export class IntrospectAuthGuard implements CanActivate {
    private readonly logger = new Logger(IntrospectAuthGuard.name);
    private readonly sdk: MosaicServerSdk;
    private readonly serviceKey: string;
    private readonly keys: AuthDecoratorKeys;
    private readonly requireClientRealm: boolean;

    constructor(
        private readonly reflector: Reflector,
        private readonly configService: ConfigService,
        options: IntrospectAuthGuardOptions,
    ) {
        this.serviceKey = options.serviceKey;
        this.keys = options.decoratorKeys;
        this.requireClientRealm = options.requireClientRealm ?? false;
        this.sdk = new MosaicServerSdk({
            serviceKey: this.serviceKey,
            baseUrl: options.apiBaseUrl || this.configService.get<string>("MOSAIC_API_URL") || "http://localhost:8084/api",
            cacheTtlMs: options.cacheTtlMs ?? 0,
            timeoutMs: options.timeoutMs ?? 5_000,
            serviceIdentitySecret: options.serviceIdentitySecret || this.configService.get<string>("SERVICE_IDENTITY_SECRET"),
            serviceTokenSecret: options.serviceTokenSecret || this.configService.get<string>("SERVICE_TOKEN_SECRET"),
        });
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();

        const anonymous = this.reflector.getAllAndOverride<boolean | "external" | "internal">(this.keys.allowAnonymous, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (anonymous) {
            const mode = anonymous === "internal" ? "internal" : "external";
            this.assertAnonymousSource(request, mode);
            return true;
        }

        const isClientMode = this.reflector.getAllAndOverride<boolean>(this.keys.clientUserAuth, [
            context.getHandler(),
            context.getClass(),
        ]);
        const isServiceMode = this.reflector.getAllAndOverride<boolean>(this.keys.serviceAuth, [
            context.getHandler(),
            context.getClass(),
        ]) || Boolean(this.reflector.getAllAndOverride<string>(this.keys.requiredGrant, [context.getHandler(), context.getClass()]));

        if (isServiceMode) {
            this.assertGatewayPlane(request, ["internal"]);
            return this.handleServiceMode(request, context);
        }
        if (isClientMode) {
            this.assertGatewayPlane(request, ["page", "publicApi"]);
            return this.handleClientMode(request);
        }
        this.assertGatewayPlane(request, ["admin"]);
        return this.handleAdminMode(request, context);
    }

    private async handleServiceMode(request: Request, context: ExecutionContext): Promise<boolean> {
        const requiredGrant = this.reflector.getAllAndOverride<string>(this.keys.requiredGrant, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (!requiredGrant) throw new ForbiddenException("服务接口未声明所需 grant");
        const token = this.extractBearerToken(request);
        if (!token) throw new UnauthorizedException("Service token not found");
        let result: IntrospectResult;
        try {
            result = await this.sdk.verifyServiceToken(token, this.serviceKey);
        } catch {
            throw new UnauthorizedException("Service identity unavailable");
        }
        if (!result.active || result.type !== "service" || !result.service) {
            throw new UnauthorizedException("Invalid service token");
        }
        if (!(result.service.grants || []).includes(requiredGrant)) {
            throw new ForbiddenException("服务未被授予所需能力");
        }
        (request as any).serviceIdentity = result.service;
        return true;
    }

    private assertAnonymousSource(request: Request, mode: "external" | "internal"): void {
        const gateway = this.readGatewayContext(request);
        if (mode === "internal") {
            if (gateway?.plane === "internal") return;
            if (gateway) throw new ForbiddenException("内部匿名接口不接受 Public/Admin Plane");
            const shared = process.env.MOSAIC_INTERNAL_CALL_SECRET;
            const supplied = request.headers["x-mosaic-internal-secret"];
            const loopback = process.env.NODE_ENV !== "production" && isLoopback(request.ip);
            if ((shared && supplied === shared) || loopback) return;
            throw new ForbiddenException("内部匿名接口仅允许平台内部调用");
        }
        if (gateway && !["page", "publicApi"].includes(gateway.plane)) {
            throw new ForbiddenException("该匿名接口不属于当前 Gateway Plane");
        }
    }

    private assertGatewayPlane(request: Request, allowed: GatewayPlane[]): void {
        const gateway = this.readGatewayContext(request);
        if (gateway && !allowed.includes(gateway.plane)) {
            throw new ForbiddenException("当前身份不能通过该 Gateway Plane 访问");
        }
    }

    private readGatewayContext(request: Request) {
        const marker = request.headers["x-mosaic-gateway"];
        const context = verifyGatewayContext(
            {
                context: headerValue(request.headers["x-mosaic-gateway-context"]),
                signature: headerValue(request.headers["x-mosaic-gateway-signature"]),
            },
            process.env.GATEWAY_CONTEXT_SECRET || process.env.SERVICE_TOKEN_SECRET,
            { audience: this.serviceKey },
        );
        if (marker === "1" && !context) throw new UnauthorizedException("无效的 Gateway context");
        return context;
    }

    private extractBearerToken(request: Request): string | null {
        const authorization = request.headers.authorization;
        if (authorization && authorization.startsWith("Bearer ")) {
            return authorization.substring(7);
        }
        return null;
    }

    private async introspect(token: string, type: "admin" | "client"): Promise<IntrospectResult> {
        try {
            return await this.sdk.introspect(token, type, type === "admin" ? this.serviceKey : undefined);
        } catch (error) {
            // 主服务不可达时按未认证处理,不能让鉴权失败悄悄放行
            this.logger.warn(`introspect 调用失败: ${(error as Error).message}`);
            return { active: false };
        }
    }

    private async handleClientMode(request: Request): Promise<boolean> {
        const gateway = this.readGatewayContext(request);
        if (gateway?.site) {
            const site = gateway.site;
            if (gateway.plane !== "publicApi" || request.get("x-mosaic-portal-origin") !== site.origin ||
                (request.method !== "GET" && request.get("origin") !== site.origin)) throw new ForbiddenException();
            const user = await this.sdk.getSiteSession(site, request.method, request.originalUrl).catch(() => {
                throw new ServiceUnavailableException("Site session unavailable");
            });
            if (!user) throw new UnauthorizedException("Site login required");
            Object.assign(request, { clientUser: user, siteContext: site });
            return true;
        }
        if (request.headers["x-mosaic-portal-origin"]) throw new UnauthorizedException("Missing site context");
        if (this.requireClientRealm) {
            const cookie = request.cookies?.clientAccessToken;
            if (typeof cookie !== "string" || !cookie) throw new UnauthorizedException("Sign in to continue");
            const identity = await this.sdk.getClientSession(cookie).catch(() => {
                throw new ServiceUnavailableException("Client session unavailable");
            });
            if (!identity) throw new UnauthorizedException("Sign in to continue");
            Object.assign(request, { clientUser: identity });
            return true;
        }
        const token = this.extractBearerToken(request) || (request as any).cookies?.clientAccessToken;
        if (!token) {
            throw new UnauthorizedException("Client user token not found");
        }
        const result = await this.introspect(token, "client");
        if (!result.active) {
            throw new UnauthorizedException("Invalid client user token");
        }
        // 字段名对齐 mosaic-core 的 req.clientUser.userId,搬过来的控制器代码不用改
        (request as any).clientUser = {
            userId: result.user?.id,
            username: result.user?.username,
            user: result.user,
        };
        return true;
    }

    private async handleAdminMode(request: Request, context: ExecutionContext): Promise<boolean> {
        const token = this.extractBearerToken(request);
        if (!token) {
            throw new UnauthorizedException("Missing or invalid authorization header");
        }
        const result = await this.introspect(token, "admin");
        if (!result.active) {
            throw new UnauthorizedException("Invalid or expired token");
        }
        const user = {
            ...(result.user ?? {}),
            perms: Array.isArray(result.perms) ? result.perms : [],
        } as Record<string, unknown> & { type?: number; perms: string[] };
        (request as any).user = user;

        const requireSuperAdmin = this.reflector.getAllAndOverride<boolean>(this.keys.superAdmin, [
            context.getHandler(),
            context.getClass(),
        ]);
        const isSuperAdmin = user.type === SUPER_ADMIN_TYPE;

        if (requireSuperAdmin && !isSuperAdmin) {
            throw new ForbiddenException("Super admin access required");
        }
        if (isSuperAdmin) {
            return true;
        }

        const allowNoPerm = this.reflector.getAllAndOverride<boolean>(this.keys.allowNoPerm, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (allowNoPerm) {
            return true;
        }

        // fail-closed:和主服务 2026-08-24 收紧的语义一致——没声明权限码的接口一律拒绝,
        // 不能让"忘记声明"的后果是放行
        // 方法级 @Perm 优先;没有就用类级 @PermResource + HTTP 方法推出动作
        const explicitPerm = this.reflector.getAllAndOverride<string>(this.keys.permCode, [
            context.getHandler(),
            context.getClass(),
        ]);
        const resource = this.reflector.getAllAndOverride<string>(this.keys.permResource, [
            context.getHandler(),
            context.getClass(),
        ]);
        const requiredPerm =
            explicitPerm || (resource ? `${resource}:${request.method === "GET" ? "read" : "write"}` : null);
        if (!requiredPerm) {
            this.logger.warn(`接口未声明权限语义(缺 @PermResource/@Perm/@AllowNoPerm/@RequireSuperAdmin): route=${request.method} ${request.url}`);
            throw new ForbiddenException("接口未声明权限语义，拒绝访问");
        }
        if (!user.perms.some((held) => matches(held, requiredPerm))) {
            this.logger.warn(`权限拒绝: route=${request.method} ${request.url} 需要=${requiredPerm}`);
            throw new ForbiddenException("无权访问该接口");
        }
        return true;
    }
}

function headerValue(value: string | string[] | undefined): string | undefined {
    return Array.isArray(value) ? value[0] : value;
}

function isLoopback(ip?: string): boolean {
    return ip === "127.0.0.1" || ip === "::1" || ip === "::ffff:127.0.0.1";
}
