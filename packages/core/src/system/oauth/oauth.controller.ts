import { Controller, Get } from "@nestjs/common";
import { ApiOperation, ApiTags } from "@nestjs/swagger";
import { AnonymousAuth } from "../../shared/decorators/auth-mode.decorator";
import { CONTENT_SCOPES, OAuthService } from "./oauth.service";

/** OAuth discovery is served by oidc-provider; only protected-resource metadata is application-specific. */
@ApiTags("OAuth")
@Controller()
export class OAuthController {
    constructor(private readonly oauth: OAuthService) {}

    @Get([".well-known/oauth-protected-resource", ".well-known/oauth-protected-resource/mcp"])
    @AnonymousAuth("external")
    @ApiOperation({ summary: "OAuth Protected Resource Metadata（RFC 9728）" })
    resourceMetadata() {
        return {
            resource: this.oauth.resource,
            authorization_servers: [this.oauth.issuer],
            scopes_supported: [...CONTENT_SCOPES],
        };
    }
}
