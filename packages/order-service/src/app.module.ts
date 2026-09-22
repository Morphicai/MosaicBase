import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { createDatabaseConfig } from "@optimus/database-config";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import { IntrospectAuthGuard } from "./shared/guards/introspect-auth.guard";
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
  providers: [{ provide: APP_GUARD, useClass: IntrospectAuthGuard }],
})
export class AppModule {}
