import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { JwtModule } from "@nestjs/jwt";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { ClientUserController } from "./client-user.controller";
import { ClientUserService } from "./client-user.service";
import { ClientUserEntity } from "./entities/client-user.entity";
import { AuthExternalIdentityEntity } from "../../system/client-auth/entities/auth-external-identity.entity";
import { ClientAuthModule } from "../../system/client-auth/client-auth.module";

@Module({
    imports: [
        TypeOrmModule.forFeature([ClientUserEntity, AuthExternalIdentityEntity]),
        ClientAuthModule,
        JwtModule.registerAsync({
            imports: [ConfigModule],
            useFactory: async (configService: ConfigService) => ({
                secret: configService.get('CLIENT_USER_JWT_SECRET', 'default-client-jwt-secret'),
                verifyOptions: { algorithms: ["HS256" as const] },
                signOptions: {
                    algorithm: "HS256" as const,
                    expiresIn: configService.get('CLIENT_USER_JWT_EXPIRES_IN', '2h'),
                },
            }),
            inject: [ConfigService],
        }),
    ],
    controllers: [ClientUserController],
    providers: [ClientUserService],
    exports: [ClientUserService], // 确保其他模块可以注入
})
export class ClientUserModule {}
