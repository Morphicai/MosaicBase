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
import { PartnerModule } from "./business/partner/partner.module";
import { PointsEngineModule } from "./business/points-engine/points-engine.module";
import { ExternalTaskModule } from "./business/external-task/external-task.module";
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
                    // 和 optimus-api 指向同一个共享 MySQL 实例（开发环境），但本服务
                    // 表结构的版本化归属是自己的 src/migrations/（database-migration-
                    // mechanism 变更起，四服务各自管理自己的迁移，不做集中管理）——
                    // 这里曾经写着"迁进来的实体靠 optimus-api 侧已有的迁移脚本"，那条
                    // 注释已经不成立：optimus-api 的 baseline migration 明确排除了
                    // 这批拆分出去的表（op_biz_partner_*/op_biz_task_completion_log
                    // 等），它们由本服务自己的 baseline 覆盖，见 src/migrations/。
                    entities: [`${__dirname}/**/*.entity{.ts,.js}`],
                    migrations: [`${__dirname}/migrations/*{.ts,.js}`],
                    synchronize: false,
                    // 未配置任何数据库连接信息时零配置回退到内置 SQLite——专属路径，
                    // 避免和 optimus-api/marketing-service 同时回退时抢占同一个文件
                    fallbackSqlitePath: "./data/partner-service.sqlite",
                }),
        }),
        TypeOrmModule.forFeature([ServiceInstallEntity]),
        PartnerModule,
        PointsEngineModule,
        ExternalTaskModule,
    ],
    controllers: [HealthController, ManifestController, InstallController],
    providers: [
        {
            provide: APP_GUARD,
            inject: [Reflector, ConfigService],
            useFactory: (reflector: Reflector, configService: ConfigService) =>
                new IntrospectAuthGuard(reflector, configService, {
                    serviceKey: process.env.OPTIMUS_SERVICE_KEY || process.env.SERVICE_KEY || "partner-service",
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
