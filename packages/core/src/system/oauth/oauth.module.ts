import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { UserModule } from "../user/user.module";
import { AuthModule } from "../auth/auth.module";
import { OAuthController } from "./oauth.controller";
import { OAuthLoginController } from "./oauth-login.controller";
import { OAuthService } from "./oauth.service";
import { OAuthAdapter } from "./oauth.adapter";
import { OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity } from "./oauth.entity";

/**
 * OAuth 2.1 Authorization Server（node-oidc-provider 集成）。
 *
 * 提供 AS Metadata、授权码 + PKCE、动态客户端注册、token 管理，
 * bridge 到现有管理员会话认证（浏览器登录后授权）。
 * Token 类型隔离：OAuth access_token 用独立 audience + type，
 * 与管理员会话 JWT 三处双向拒收。
 */
@Module({
    imports: [
        JwtModule.registerAsync({
            imports: [ConfigModule],
            inject: [ConfigService],
            useFactory: (config: ConfigService) => ({
                secret: config.get<string>("jwt.secretkey"),
            }),
        }),
        TypeOrmModule.forFeature([OAuthAuthorizationCodeEntity, OAuthRefreshTokenEntity, OAuthGrantEntity]),
        UserModule,
        AuthModule,
    ],
    controllers: [OAuthController, OAuthLoginController],
    providers: [OAuthService, OAuthAdapter],
    exports: [OAuthService, OAuthAdapter],
})
export class OAuthModule {}
