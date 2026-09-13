import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import { IntrospectAuthGuard } from "./shared/guards/introspect-auth.guard";
import { ActivityModule } from "./business/activity/activity.module";
import { AppointmentModule } from "./business/appointment/appointment.module";
import { RewardClaimRecordModule } from "./business/reward-claim-record/reward-claim-record.module";
import { ActivityEntity } from "./business/activity/entities/activity.entity";
import { AppointmentEntity } from "./business/appointment/entities/appointment.entity";
import { RewardClaimRecordEntity } from "./business/reward-claim-record/entities/reward-claim-record.entity";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forFeature([ActivityEntity, AppointmentEntity, RewardClaimRecordEntity]),
    ActivityModule,
    AppointmentModule,
    RewardClaimRecordModule,
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService): TypeOrmModuleOptions => ({
        type: "mysql",
        host: config.get<string>("DATABASE_HOST") || "localhost",
        port: parseInt(config.get<string>("DATABASE_PORT") || "3306", 10),
        username: config.get<string>("DATABASE_USERNAME") || "root",
        password: config.get<string>("DATABASE_PASSWORD"),
        database: config.get<string>("DATABASE_NAME") || "optimus",
        entities: [`${__dirname}/**/*.entity{.ts,.js}`],
        synchronize: false,
        keepConnectionAlive: true,
        connectTimeout: 60000,
        retryAttempts: 3,
        retryDelay: 3000,
      }),
    }),
  ],
  controllers: [HealthController, ManifestController],
  providers: [{ provide: APP_GUARD, useClass: IntrospectAuthGuard }],
})
export class AppModule {}
