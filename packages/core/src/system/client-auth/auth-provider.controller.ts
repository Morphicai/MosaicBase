import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { Body, Controller, ForbiddenException, Get, HttpCode, Param, Post, Query, Req, Res, ServiceUnavailableException } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthProviderRuntimeService } from "./providers/auth-provider-runtime.service";
import { BeginProviderAuthDto, CompleteProviderAuthDto, DiscoverLoginDto, NativePasswordEnrollmentDto, AuthAdapterActionDto, CancelAuthTransactionDto } from "./dto/auth-provider.dto";
import { LocalPasswordEnrollmentService } from "./providers/local-password-enrollment.service";
import { ClientSessionService, ClientSessionTokens } from "./client-session.service";
import { AuthSsoDiscoveryService } from "./auth-sso-discovery.service";
import { LoginProtectionService } from "../user/login-protection.service";
import { AppHttpCode } from "../../shared/enums/code.enum";
import { pendingLinkId, pendingLinkRedirect } from "./auth-link-error";
import { AuthEntryDomain, parseAuthEntryDomain } from "./auth-entry-domain";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireClientResource } from "../../shared/decorators/client-resource-policy.decorator";

/**
 * The only public Provider surface. No request field can supply an issuer, JWKS endpoint,
 * Driver key, secret or arbitrary post-login redirect.
 */
@ApiTags("C端外部登录")
@Controller("auth")
export class AuthProviderController {
    constructor(
        private readonly runtime: AuthProviderRuntimeService,
        private readonly enrollment: LocalPasswordEnrollmentService,
        private readonly sessions: ClientSessionService,
        private readonly config: ConfigService,
        private readonly discovery: AuthSsoDiscoveryService,
        private readonly protection: LoginProtectionService,
    ) {}

    @Post("realms/:realmKey/begin")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "开始已绑定 Provider 的认证事务（applicationKey 声明目标应用,缺省 client-app）" })
    async begin(@Param("realmKey") realmKey: string, @Body() dto: BeginProviderAuthDto, @Req() request: Request): Promise<ResultData> {
        // 管理端 begin 限流（原 admin-sso 子系统语义并入统一链）：声明 admin-app 的事务创建
        // 不能放任刷量。声明与实际归属不符时 runtime 以 404 拒绝,限流方向 fail-closed。
        if (dto.applicationKey !== undefined && parseAuthEntryDomain(dto.applicationKey) === AuthEntryDomain.ADMIN) {
            const retryAfterSeconds = await this.protection.beforeAdminSsoBegin(request.socket?.remoteAddress || request.ip || "unknown");
            if (retryAfterSeconds) {
                return ResultData.fail(AppHttpCode.LOGIN_RATE_LIMITED, "Login protection required", { protection: { challengeRequired: false, retryAfterSeconds } });
            }
        }
        const result = await this.runtime.begin(realmKey, dto.connectionKey, dto.operation || "signIn", dto.applicationKey);
        return ResultData.ok(result);
    }

    @Post("discover")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "标识符优先登录发现:按邮箱域名路由到企业身份源(按对端地址限流,不泄露账号存在性)" })
    async discover(@Body() dto: DiscoverLoginDto, @Req() request: Request, @Res({ passthrough: true }) response: Response, @Query("locale") locale?: string): Promise<ResultData> {
        noStore(response);
        const retryAfterSeconds = await this.protection.beforeSsoDiscover(request.socket?.remoteAddress || request.ip || "unknown");
        if (retryAfterSeconds) {
            return ResultData.fail(AppHttpCode.LOGIN_RATE_LIMITED, "Login protection required", { protection: { challengeRequired: false, retryAfterSeconds } });
        }
        return ResultData.ok(await this.discovery.discover(dto.identifier, locale));
    }

    @Post("trials/realms/:realmKey/begin")
    @RequireSuperAdmin()
    @HttpCode(200)
    @ApiOperation({ summary: "管理员试登录：只检查来源，不创建业务用户或会话" })
    async beginTrial(@Param("realmKey") realmKey: string, @Body() dto: BeginProviderAuthDto): Promise<ResultData> {
        return ResultData.ok(await this.runtime.beginTrial(realmKey, dto.connectionKey));
    }

    @Get("realms/:realmKey/public-config")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "读取 Realm 安全公开配置与可用登录方式" })
    async publicConfig(@Param("realmKey") realmKey: string, @Query("locale") locale?: string): Promise<ResultData> {
        return ResultData.ok(await this.runtime.publicConfig(realmKey, locale));
    }

    @Get("session")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "通过当前平台 Cookie 查询可信用户" })
    async session(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const accessToken = request.cookies?.clientAccessToken;
        if (!accessToken) return ResultData.ok({ authenticated: false, user: null, realmKey: null });
        try {
            const session = await this.sessions.verifyAccessToken(accessToken);
            if (session && request.query?.verifyCenter === "1") {
                const center = await this.sessions.centerSession(request.cookies?.["__Host-mosaic-center"]);
                if (!center || center.sid !== session.sid || center.realm !== session.realm || center.user.userId !== session.user.userId) {
                    return ResultData.ok({ authenticated: false, user: null, realmKey: null });
                }
            }
            return ResultData.ok(session
                ? { authenticated: true, user: await this.sessions.publicProfile(session.user), realmKey: session.realm }
                : { authenticated: false, user: null, realmKey: null });
        } catch {
            throw new ServiceUnavailableException("Auth session temporarily unavailable");
        }
    }

    private requirePrimaryBrowser(request: Request) {
        if (!this.sessions.siteLoginEnabled()) return;
        const source = request.headers.origin;
        const context = request.headers["sec-fetch-site"];
        if ((source && source !== new URL(process.env.MOSAIC_PORTAL_PUBLIC_URL!).origin) ||
            (context && context !== "same-origin")) throw new ForbiddenException("Primary site request required");
    }

    @Post("session/logout")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "撤销当前平台 Session 并清除 Cookie" })
    async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        this.requirePrimaryBrowser(request);
        try {
            const accessToken = request.cookies?.clientAccessToken;
            const center = request.cookies?.["__Host-mosaic-center"];
            if (center) await this.sessions.revokeCenter(center);
            const session = accessToken ? await this.sessions.verifyAccessToken(accessToken) : null;
            if (session) await this.sessions.revoke(session.sid);
            if (request.cookies?.clientRefreshToken) await this.sessions.revokeRefreshToken(request.cookies.clientRefreshToken);
        } catch {
            throw new ServiceUnavailableException("Auth logout temporarily unavailable");
        } finally {
            const options = this.cookieOptions();
            response.clearCookie("clientAccessToken", options);
            response.clearCookie("clientRefreshToken", options);
            if (this.sessions.siteLoginEnabled()) response.clearCookie("__Host-mosaic-center", { secure: true, path: "/" });
        }
        return ResultData.ok(null, "退出成功");
    }

    @Post("transactions/:transactionId/complete")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "完成一次性 Provider 认证事务并建立平台 Cookie Session" })
    async complete(
        @Param("transactionId") transactionId: string,
        @Body() dto: CompleteProviderAuthDto,
        @Req() request: Request,
        @Res({ passthrough: true }) response: Response,
    ): Promise<ResultData> {
        try {
            const result = await this.runtime.complete(transactionId, { ...dto }, request.ip || (request as any).connection?.remoteAddress);
            if (result.trialOnly) return ResultData.ok({ verified: true }, "登录方式验证成功");
            if (result.verificationRequired) return ResultData.ok({ verificationRequired: true, message: "请完成供应商要求的邮箱或手机号验证" }, "需要完成验证");
            // 管理域事务:不写任何 C 端 Cookie,由管理端 BFF 用票据完成会话交接。
            if (result.adminSso) return ResultData.ok({ adminSso: true, redirectUri: result.adminSso.redirectUri }, "管理端登录就绪");
            this.writeSessionCookies(response, result.tokens);
            // Platform and external tokens stay in httpOnly cookies / server memory, not JSON.
            return ResultData.ok({ user: await this.sessions.publicProfile(result.user) }, "登录成功");
        } catch (error) {
            const linkId = pendingLinkId(error);
            if (linkId) this.writePendingLinkCookie(response, linkId);
            throw error;
        }
    }

    @Post("transactions/:transactionId/actions/:action")
    @AnonymousAuth("external")
    @HttpCode(200)
    async invoke(@Param("transactionId") transactionId: string, @Param("action") action: string,
        @Body() dto: AuthAdapterActionDto, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        return ResultData.ok(await this.runtime.invoke(transactionId, action, dto.values, dto.transactionToken));
    }

    @Post("transactions/:transactionId/cancel")
    @AnonymousAuth("external")
    @HttpCode(200)
    async cancel(@Param("transactionId") transactionId: string, @Body() dto: CancelAuthTransactionDto,
        @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        return ResultData.ok(await this.runtime.cancel(transactionId, dto.transactionToken));
    }

    @Get("transactions/:transactionId/status")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "读取一次性认证 Challenge 状态" })
    async challengeStatus(@Param("transactionId") transactionId: string, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        return ResultData.ok(await this.runtime.challengeStatus(transactionId));
    }

    @Get("callback")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "固定 OIDC callback；由 state 定位一次性认证事务" })
    async callback(
        @Query("state") state: string,
        @Query("code") code: string,
        @Req() _request: Request,
        @Res() response: Response,
        @Query("error") providerError?: string,
    ): Promise<void> {
        try {
            const result = await this.runtime.completeByProviderState(state, { state, code }, providerError);
            if (result.callbackOutcome) {
                noStore(response);
                response.redirect(appendQuery(result.completionRedirectUri, "auth_result", result.callbackOutcome));
                return;
            }
            if (result.trialOnly) {
                response.type("html").send("<!doctype html><meta charset=utf-8><title>登录方式已验证</title><p>登录方式已验证，可返回管理后台发布。</p>");
                return;
            }
            // 域分发(关卡③/④):管理域事务带着一次性票据重定向回管理端控制台,不写 C 端 Cookie。
            if (result.adminSso) {
                response.redirect(result.adminSso.redirectUri);
                return;
            }
            this.writeSessionCookies(response, result.tokens);
            response.redirect(result.completionRedirectUri);
        } catch (error) {
            const linkId = pendingLinkId(error);
            if (!linkId) throw error;
            this.writePendingLinkCookie(response, linkId);
            response.redirect(appendQuery(pendingLinkRedirect(error) || "/auth", "auth_link", "required"));
        }
    }

    @Get("links/pending")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "检查当前浏览器是否有待完成的账号关联" })
    async pendingLink(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const linkId = request.cookies?.authPendingLink;
        return ResultData.ok({ required: typeof linkId === "string" && await this.runtime.hasPendingLink(linkId) });
    }

    @Post("links/pending/complete")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @HttpCode(200)
    @ApiOperation({ summary: "用新近重新认证的旧账号完成一次性身份关联" })
    async completePendingLink(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const linkId = request.cookies?.authPendingLink;
        if (typeof linkId !== "string") return ResultData.fail(400, "Account link is missing or expired");
        const session = (request as any).clientUser;
        const result = await this.runtime.completePendingLink(linkId, {
            userId: String(session.userId), identityDomainId: String(session.identityDomainId),
            connectionId: String(session.connectionId), authenticatedAt: session.authenticatedAt,
        });
        response.clearCookie("authPendingLink", this.cookieOptions());
        return ResultData.ok(result);
    }

    @Post("realms/:realmKey/connections/:connectionKey/register")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "通过内置用户名密码 Provider 注册并建立平台会话" })
    async registerNativePassword(
        @Param("realmKey") realmKey: string,
        @Param("connectionKey") connectionKey: string,
        @Body() dto: NativePasswordEnrollmentDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<ResultData> {
        const result = await this.enrollment.enroll(realmKey, connectionKey, dto);
        this.writeSessionCookies(response, result.tokens);
        return ResultData.ok({ user: await this.sessions.publicProfile(result.user) }, "注册成功");
    }

    @Post("session/refresh")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "轮换平台 C端 session Cookie" })
    async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        this.requirePrimaryBrowser(request);
        const refreshToken = request.cookies?.clientRefreshToken;
        if (!refreshToken) return ResultData.fail(401, "Refresh token not found");
        const tokens = await this.sessions.rotateRefreshToken(refreshToken);
        if (!tokens) return ResultData.fail(401, "Invalid refresh token");
        this.writeSessionCookies(response, tokens);
        return ResultData.ok(null, "令牌刷新成功");
    }

    private writeSessionCookies(response: Response, tokens: ClientSessionTokens): void {
        noStore(response);
        const base = this.cookieOptions();
        if (tokens.centerId) response.cookie("__Host-mosaic-center", tokens.centerId, {
            httpOnly: true, sameSite: "lax", secure: true, path: "/", maxAge: 7 * 86400_000,
        });
        response.cookie("clientAccessToken", tokens.accessToken, { ...base, maxAge: tokens.expiresIn * 1000 });
        response.cookie("clientRefreshToken", tokens.refreshToken, { ...base, maxAge: 7 * 24 * 60 * 60 * 1000 });
    }

    private writePendingLinkCookie(response: Response, linkId: string): void {
        noStore(response);
        response.cookie("authPendingLink", linkId, { ...this.cookieOptions(), maxAge: 5 * 60 * 1000 });
    }

    private cookieOptions() {
        return {
            httpOnly: true,
            secure: this.config.get("NODE_ENV") === "production",
            sameSite: "lax" as const,
            domain: this.config.get("COOKIE_DOMAIN"),
        };
    }
}

function appendQuery(uri: string, key: string, value: string): string {
    const relative = uri.startsWith("/") && !uri.startsWith("//");
    const url = new URL(uri, "http://local.invalid");
    url.searchParams.set(key, value);
    return relative ? `${url.pathname}${url.search}${url.hash}` : url.toString();
}

function noStore(response: Response): void {
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
    response.setHeader("Pragma", "no-cache");
}
