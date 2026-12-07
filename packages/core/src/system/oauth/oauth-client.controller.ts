import { Controller, ForbiddenException, Param, Post } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { RequireSuperAdmin } from "../../shared/decorators/super-admin.decorator";
import { OAuthService } from "./oauth.service";

@ApiTags("OAuth clients")
@Controller("oauth/clients")
export class OAuthClientController {
    constructor(private readonly oauth: OAuthService) {}

    @Post(":clientId/revoke")
    @RequireSuperAdmin()
    @ApiOperation({ summary: "撤销动态客户端及其全部授权" })
    async revoke(@Param("clientId") clientId: string): Promise<{ revoked: true }> {
        if (!/^[A-Za-z0-9_-]{8,256}$/.test(clientId)) throw new ForbiddenException("Invalid OAuth client");
        await this.oauth.revokeClient(clientId);
        return { revoked: true };
    }
}
