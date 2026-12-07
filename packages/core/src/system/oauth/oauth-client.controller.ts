import { Controller, ForbiddenException, Param, Post, Req } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { OAuthService } from "./oauth.service";
import { UserType } from "../../shared/enums/user.enum";

@ApiTags("OAuth clients")
@Controller("oauth/clients")
export class OAuthClientController {
    constructor(private readonly oauth: OAuthService) {}

    @Post(":clientId/revoke")
    @ApiOperation({ summary: "撤销动态客户端及其全部授权" })
    async revoke(@Param("clientId") clientId: string, @Req() req: Request): Promise<{ revoked: true }> {
        if ((req as any).user?.type !== UserType.SUPER_ADMIN) throw new ForbiddenException("Only super administrators can revoke OAuth clients");
        if (!/^[A-Za-z0-9_-]{8,256}$/.test(clientId)) throw new ForbiddenException("Invalid OAuth client");
        await this.oauth.revokeClient(clientId);
        return { revoked: true };
    }
}
