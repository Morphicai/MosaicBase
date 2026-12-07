import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserModule } from "../user/user.module";
import { AuthModule } from "../auth/auth.module";
import { OAuthController } from "./oauth.controller";
import { OAuthLoginController } from "./oauth-login.controller";
import { OAuthClientController } from "./oauth-client.controller";
import { OAuthService } from "./oauth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthCleanupService } from "./oauth-cleanup.service";
import { OAuthSourceService } from "./oauth-source.service";
import { AuthConnectionEntity } from "../client-auth/entities/auth-connection.entity";
import { AuthRealmConnectionEntity } from "../client-auth/entities/auth-realm-connection.entity";
import { AdminAuthIdentityEntity } from "../client-auth/entities/admin-auth-identity.entity";
import { AuthProviderIntegrationEntity } from "../client-auth/onboarding/auth-provider-integration.entity";
import { OAuthGrantEntity, OAuthModelEntity, OAuthQuotaEntity } from "./oauth.entity";

/** OAuth/OIDC protocol server plus Mosaic identity, persistence and authorization adapters. */
@Module({
    imports: [
        ConfigModule,
        TypeOrmModule.forFeature([OAuthModelEntity, OAuthGrantEntity, OAuthQuotaEntity, AuthConnectionEntity, AuthRealmConnectionEntity, AuthProviderIntegrationEntity, AdminAuthIdentityEntity]),
        UserModule,
        AuthModule,
    ],
    controllers: [OAuthController, OAuthLoginController, OAuthClientController],
    providers: [OAuthService, OAuthAdapter, OAuthCleanupService, OAuthSourceService],
    exports: [OAuthService, OAuthAdapter],
})
export class OAuthModule {}
