import { Body, Controller, Get, HttpCode, Param, Post, Query, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { ConfigService } from "@nestjs/config";
import { Request, Response } from "express";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { ResultData } from "../../shared/utils/result";
import { AuthProviderRuntimeService, ProviderCompleteResponse } from "./providers/auth-provider-runtime.service";
import { BeginProviderAuthDto, CompleteProviderAuthDto } from "./dto/auth-provider.dto";

/**
 * The only public Provider surface. No request field can supply an issuer, JWKS endpoint,
 * Driver key, secret or arbitrary post-login redirect.
 */
@ApiTags("C端外部登录")
@Controller("auth")
export class AuthProviderController {
    constructor(
        private readonly runtime: AuthProviderRuntimeService,
        private readonly config: ConfigService,
    ) {}

    @Post("realms/:realmKey/begin")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "开始已绑定 Provider 的认证事务" })
    async begin(@Param("realmKey") realmKey: string, @Body() dto: BeginProviderAuthDto): Promise<ResultData> {
        const result = await this.runtime.begin(realmKey, dto.connectionKey);
        return ResultData.ok(result);
    }

    @Post("transactions/:transactionId/complete")
    @AnonymousAuth("external")
    @HttpCode(200)
    @ApiOperation({ summary: "完成一次性 Provider 认证事务并建立平台 Cookie Session" })
    async complete(
        @Param("transactionId") transactionId: string,
        @Body() dto: CompleteProviderAuthDto,
        @Res({ passthrough: true }) response: Response,
    ): Promise<ResultData> {
        const result = await this.runtime.complete(transactionId, { ...dto });
        this.writeSessionCookies(response, result);
        // Platform and external tokens stay in httpOnly cookies / server memory, not JSON.
        return ResultData.ok({ user: safeUser(result.user) }, "登录成功");
    }

    @Get("callback")
    @AnonymousAuth("external")
    @ApiOperation({ summary: "固定 OIDC callback；由 state 定位一次性认证事务" })
    async callback(
        @Query("state") state: string,
        @Query("code") code: string,
        @Req() _request: Request,
        @Res() response: Response,
    ): Promise<void> {
        const result = await this.runtime.completeByProviderState(state, { state, code });
        this.writeSessionCookies(response, result);
        response.redirect(result.completionRedirectUri);
    }

    private writeSessionCookies(response: Response, result: ProviderCompleteResponse): void {
        const base = {
            httpOnly: true,
            secure: this.config.get("NODE_ENV") === "production",
            sameSite: "lax" as const,
            domain: this.config.get("COOKIE_DOMAIN"),
        };
        response.cookie("clientAccessToken", result.tokens.accessToken, { ...base, maxAge: result.tokens.expiresIn * 1000 });
        response.cookie("clientRefreshToken", result.tokens.refreshToken, { ...base, maxAge: 7 * 24 * 60 * 60 * 1000 });
    }
}

function safeUser(value: unknown): Record<string, unknown> {
    if (!value || typeof value !== "object") return {};
    const user = value as Record<string, unknown>;
    return Object.fromEntries(["userId", "username", "nickname", "avatar", "email", "status", "createdAt"]
        .filter((key) => user[key] !== undefined)
        .map((key) => [key, user[key]]));
}
