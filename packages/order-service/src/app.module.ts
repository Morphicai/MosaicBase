import { Module } from "@nestjs/common";
import { APP_GUARD, Reflector } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { IntrospectAuthGuard } from "@mosaic-base/service-auth-guard";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import {
    ALLOW_ANONYMOUS_KEY,
    CLIENT_USER_AUTH_KEY,
    PERM_CODE_KEY,
    PERM_RESOURCE_KEY,
    ALLOW_NO_PERM_KEY,
    SUPER_ADMIN_KEY,
    SERVICE_AUTH_KEY,
    REQUIRED_GRANT_KEY,
} from "./shared/decorators/auth.decorators";
import { CommerceModule } from "./business/commerce/commerce.module";
import { commerceDatabaseConfig } from "./database.config";
import { InstallController } from "./install/install.controller";
import { ServiceInstallEntity } from "./install/entities/service-install.entity";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: () => ({ ...commerceDatabaseConfig(), migrationsRun: true }),
    }),
    TypeOrmModule.forFeature([ServiceInstallEntity]),
    CommerceModule,
  ],
  controllers: [HealthController, ManifestController, InstallController],
  providers: [
    {
      provide: APP_GUARD,
      inject: [Reflector, ConfigService],
      useFactory: (reflector: Reflector, configService: ConfigService) =>
        new IntrospectAuthGuard(reflector, configService, {
          serviceKey: process.env.MOSAIC_SERVICE_KEY || process.env.SERVICE_KEY || "order-service",
          requireClientRealm: true,
          decoratorKeys: {
            allowAnonymous: ALLOW_ANONYMOUS_KEY,
            clientUserAuth: CLIENT_USER_AUTH_KEY,
            permCode: PERM_CODE_KEY,
            permResource: PERM_RESOURCE_KEY,
            allowNoPerm: ALLOW_NO_PERM_KEY,
            superAdmin: SUPER_ADMIN_KEY,
            serviceAuth: SERVICE_AUTH_KEY,
            requiredGrant: REQUIRED_GRANT_KEY,
          },
        }),
    },
  ],
})
export class AppModule {}
