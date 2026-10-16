import { Module } from "@nestjs/common";
import { APP_GUARD, Reflector } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { createDatabaseConfig } from "@mosaic-base/database-config";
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
import { OrderModule } from "./business/order/order.module";
import { OrderEntity } from "./business/order/entities/order.entity";
import { InstallController } from "./install/install.controller";
import { ServiceInstallEntity } from "./install/entities/service-install.entity";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (): TypeOrmModuleOptions =>
        createDatabaseConfig({
          entities: [`${__dirname}/**/*.entity{.ts,.js}`],
          migrations: [`${__dirname}/migrations/*{.ts,.js}`],
          synchronize: false,
          // 未配置任何数据库连接信息时零配置回退到内置 SQLite——专属路径，
          // 避免和 optimus-api/partner-service/marketing-service 同时回退时
          // 抢占同一个文件
          fallbackSqlitePath: "./data/order-service.sqlite",
        }),
    }),
    TypeOrmModule.forFeature([OrderEntity, ServiceInstallEntity]),
    OrderModule,
  ],
  controllers: [HealthController, ManifestController, InstallController],
  providers: [
    {
      provide: APP_GUARD,
      inject: [Reflector, ConfigService],
      useFactory: (reflector: Reflector, configService: ConfigService) =>
        new IntrospectAuthGuard(reflector, configService, {
          serviceKey: process.env.OPTIMUS_SERVICE_KEY || process.env.SERVICE_KEY || "order-service",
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
