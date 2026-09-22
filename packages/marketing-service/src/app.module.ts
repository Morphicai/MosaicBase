import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import { IntrospectAuthGuard } from "./shared/guards/introspect-auth.guard";
import { ActivityModule } from "./business/activity/activity.module";
import { AppointmentModule } from "./business/appointment/appointment.module";
import { RewardClaimRecordModule } from "./business/reward-claim-record/reward-claim-record.module";
import { ActivityEntity } from "./business/activity/entities/activity.entity";
import { AppointmentEntity } from "./business/appointment/entities/appointment.entity";
import { RewardClaimRecordEntity } from "./business/reward-claim-record/entities/reward-claim-record.entity";
import { InstallController } from "./install/install.controller";
import { ServiceInstallEntity } from "./install/entities/service-install.entity";
import { InternalGatewayChainController } from "./internal-gateway-chain.controller";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forFeature([ActivityEntity, AppointmentEntity, RewardClaimRecordEntity, ServiceInstallEntity]),
    ActivityModule,
    AppointmentModule,
    RewardClaimRecordModule,
    TypeOrmModule.forRootAsync({
      useFactory: (): TypeOrmModuleOptions =>
        createDatabaseConfig({
          entities: [`${__dirname}/**/*.entity{.ts,.js}`],
          migrations: [`${__dirname}/migrations/*{.ts,.js}`],
          synchronize: false,
          // 未配置任何数据库连接信息时零配置回退到内置 SQLite——专属路径，
          // 避免和 optimus-api/partner-service 同时回退时抢占同一个文件
          fallbackSqlitePath: "./data/marketing-service.sqlite",
        }),
    }),
  ],
  controllers: [HealthController, ManifestController, InstallController, InternalGatewayChainController],
  providers: [{ provide: APP_GUARD, useClass: IntrospectAuthGuard }],
})
export class AppModule {}
