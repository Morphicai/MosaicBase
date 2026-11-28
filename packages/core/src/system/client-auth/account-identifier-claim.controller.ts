import { Body, Controller, Get, HttpCode, Param, Post, Req, Res } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { Request, Response } from "express";
import { ClientUserAuth } from "../../shared/decorators/auth-mode.decorator";
import { RequireClientResource } from "../../shared/decorators/client-resource-policy.decorator";
import { ResultData } from "../../shared/utils/result";
import { AccountIdentifierClaimService } from "./account-identifier-claim.service";
import { BeginAccountIdentifierClaimDto, ConfirmAccountIdentifierClaimDto } from "./dto/account-identifier-claim.dto";

@ApiTags("C端账号标识")
@Controller("auth/identifiers")
export class AccountIdentifierClaimController {
    constructor(private readonly claims: AccountIdentifierClaimService) {}

    @Get()
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @ApiOperation({ summary: "列出当前账号已绑定标识的脱敏信息" })
    async list(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const session = (request as any).clientUser;
        return ResultData.ok(await this.claims.listCurrent(String(session.userId), session.realm));
    }

    @Post("claims")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @HttpCode(200)
    @ApiOperation({ summary: "为当前账号发起短期邮箱或手机控制权验证" })
    async begin(@Req() request: Request, @Body() dto: BeginAccountIdentifierClaimDto, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const session = (request as any).clientUser;
        return ResultData.ok(await this.claims.begin(session.userId, session.realm, dto.kind, dto.value));
    }

    @Post("claims/:claimId/confirm")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @HttpCode(200)
    @ApiOperation({ summary: "消费一次性证明并正式绑定邮箱或手机" })
    async confirm(@Req() request: Request, @Param("claimId") claimId: string, @Body() dto: ConfirmAccountIdentifierClaimDto, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const session = (request as any).clientUser;
        return ResultData.ok(await this.claims.confirm(String(session.userId), session.realm, claimId, dto.code, {
            replaceIdentifierId: dto.replaceIdentifierId, authenticatedAt: session.authenticatedAt,
        }));
    }

    @Post(":identifierId/unbind")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @HttpCode(200)
    @ApiOperation({ summary: "新近认证后解绑当前账号的邮箱或手机号" })
    async unbind(@Req() request: Request, @Param("identifierId") identifierId: string, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const session = (request as any).clientUser;
        return ResultData.ok(await this.claims.unbind(String(session.userId), session.realm, identifierId, session.authenticatedAt));
    }

    @Post("disputes")
    @ClientUserAuth()
    @RequireClientResource({ realmKeys: ["*"], identityDomainKeys: ["*"], minimumStrength: 1 })
    @HttpCode(200)
    @ApiOperation({ summary: "登记标识归属争议，不自动转移现有归属" })
    async dispute(@Req() request: Request, @Body() dto: BeginAccountIdentifierClaimDto, @Res({ passthrough: true }) response: Response): Promise<ResultData> {
        noStore(response);
        const session = (request as any).clientUser;
        return ResultData.ok(await this.claims.openDispute(String(session.userId), session.realm, dto.kind, dto.value));
    }
}

function noStore(response: Response): void {
    response.setHeader("Cache-Control", "private, no-store, max-age=0");
}
