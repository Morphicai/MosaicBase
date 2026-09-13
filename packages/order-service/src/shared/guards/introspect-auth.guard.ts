import { CanActivate, ExecutionContext, ForbiddenException, Injectable, Logger, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ConfigService } from "@nestjs/config";
import { Request } from "express";
import { IntrospectResult, OptimusServerSdk, GatewayPlane, verifyGatewayContext } from "@optimus/server-sdk";
import {
    ALLOW_ANONYMOUS_KEY,
    ALLOW_NO_PERM_KEY,
    CLIENT_USER_AUTH_KEY,
    PERM_CODE_KEY,
    PERM_RESOURCE_KEY,
    SUPER_ADMIN_KEY,
    REQUIRED_GRANT_KEY,
    SERVICE_AUTH_KEY,
} from "../decorators/auth.decorators";
import { matches } from "@optimus/permission";

// 与 optimus-api 的 UserType.SUPER_ADMIN 取值对齐(introspect 透传的就是这个数字)
const SUPER_ADMIN_TYPE = 0;

/**
 * partner-service 的全局鉴权守卫。UnifiedAuthGuard 依赖 optimus-api 本地的
 * UserService/AuthService/ClientUserService(直接查库拿 JWT payload、查 perms)——
 * 这些依赖搬不出来,搬了等于把整个用户体系也复制一份,数据双写风险巨大。
 * 这里通过 @optimus/server-sdk 调平台 introspect：token 换身份的活交给 optimus-api，
 * fail-closed 的判定逻辑(没声明权限语义就拒绝)在本地复刻,和主服务保持同一套心智模型。
 */
@Injectable()
export class IntrospectAuthGuard implements CanActivate {
    private readonly logger = new Logger(IntrospectAuthGuard.name);
    private readonly sdk: OptimusServerSdk;
    private readonly serviceKey = process.env.OPTIMUS_SERVICE_KEY || process.env.SERVICE_KEY || "order-service";

    constructor(private readonly reflector: Reflector, private readonly configService: ConfigService) {
        this.sdk = new OptimusServerSdk({
            baseUrl: this.configService.get<string>("OPTIMUS_API_URL") || "http://localhost:8084/api",
            // 权限撤销需要对下一个请求立即生效，守卫不缓存 introspect 结果。
            cacheTtlMs: 0,
            timeoutMs: 5_000,
        });
    }

    async canActivate(context: ExecutionContext): Promise<boolean> {
        const request = context.switchToHttp().getRequest<Request>();

        const anonymous = this.reflector.getAllAndOverride<boolean | "external" | "internal">(ALLOW_ANONYMOUS_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (anonymous) {
            const mode = anonymous === "internal" ? "internal" : "external";
            this.assertAnonymousSource(request, mode);
            return true;
        }

        const isClientMode = this.reflector.getAllAndOverride<boolean>(CLIENT_USER_AUTH_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        const isServiceMode = this.reflector.getAllAndOverride<boolean>(SERVICE_AUTH_KEY, [
            context.getHandler(),
            context.getClass(),
        ]) || Boolean(this.reflector.getAllAndOverride<string>(REQUIRED_GRANT_KEY, [context.getHandler(), context.getClass()]));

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
        const requiredGrant = this.reflector.getAllAndOverride<string>(REQUIRED_GRANT_KEY, [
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
            const shared = process.env.OPTIMUS_INTERNAL_CALL_SECRET;
            const supplied = request.headers["x-optimus-internal-secret"];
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

    private readGatewayContext(request: Request): { plane: GatewayPlane; audience: string } | null {
        const marker = request.headers["x-optimus-gateway"];
        const context = verifyGatewayContext(
            {
                context: headerValue(request.headers["x-optimus-gateway-context"]),
                signature: headerValue(request.headers["x-optimus-gateway-signature"]),
            },
            process.env.GATEWAY_CONTEXT_SECRET || process.env.SERVICE_TOKEN_SECRET,
            { audience: this.serviceKey },
        );
        if (marker === "1" && !context) throw new UnauthorizedException("无效的 Gateway context");
        return context ? { plane: context.plane, audience: context.audience } : null;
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
            return await this.sdk.introspect(token, type);
        } catch (error) {
            // 主服务不可达时按未认证处理,不能让鉴权失败悄悄放行
            this.logger.warn(`introspect 调用失败: ${(error as Error).message}`);
            return { active: false };
        }
    }

    private async handleClientMode(request: Request): Promise<boolean> {
        const token = this.extractBearerToken(request) || (request as any).cookies?.clientAccessToken;
        if (!token) {
            throw new UnauthorizedException("Client user token not found");
        }
        const result = await this.introspect(token, "client");
        if (!result.active) {
            throw new UnauthorizedException("Invalid client user token");
        }
        // 字段名对齐 optimus-api 的 req.clientUser.userId,搬过来的控制器代码不用改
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

        const requireSuperAdmin = this.reflector.getAllAndOverride<boolean>(SUPER_ADMIN_KEY, [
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

        const allowNoPerm = this.reflector.getAllAndOverride<boolean>(ALLOW_NO_PERM_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        if (allowNoPerm) {
            return true;
        }

        // fail-closed:和主服务 2026-08-24 收紧的语义一致——没声明权限码的接口一律拒绝,
        // 不能让"忘记声明"的后果是放行
        // 方法级 @Perm 优先;没有就用类级 @PermResource + HTTP 方法推出动作
        const explicitPerm = this.reflector.getAllAndOverride<string>(PERM_CODE_KEY, [
            context.getHandler(),
            context.getClass(),
        ]);
        const resource = this.reflector.getAllAndOverride<string>(PERM_RESOURCE_KEY, [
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
