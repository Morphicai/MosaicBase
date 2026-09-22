import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import { IntrospectAuthGuard } from "./shared/guards/introspect-auth.guard";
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
    providers: [{ provide: APP_GUARD, useClass: IntrospectAuthGuard }],
})
export class AppModule {}
