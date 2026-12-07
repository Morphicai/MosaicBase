import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserModule } from "../user/user.module";
import { AuthModule } from "../auth/auth.module";
import { OAuthController } from "./oauth.controller";
import { OAuthLoginController } from "./oauth-login.controller";
import { OAuthService } from "./oauth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthCleanupService } from "./oauth-cleanup.service";
import { OAuthGrantEntity, OAuthModelEntity } from "./oauth.entity";

/** OAuth/OIDC protocol server plus Mosaic identity, persistence and authorization adapters. */
@Module({
    imports: [
        ConfigModule,
        TypeOrmModule.forFeature([OAuthModelEntity, OAuthGrantEntity]),
        UserModule,
        AuthModule,
    ],
    controllers: [OAuthController, OAuthLoginController],
    providers: [OAuthService, OAuthAdapter, OAuthCleanupService],
    exports: [OAuthService, OAuthAdapter],
})
export class OAuthModule {}
