import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { ConfigModule, ConfigService } from "@nestjs/config";
import { TypeOrmModule, TypeOrmModuleOptions } from "@nestjs/typeorm";
import { HealthController } from "./health.controller";
import { ManifestController } from "./manifest.controller";
import { IntrospectAuthGuard } from "./shared/guards/introspect-auth.guard";
import { OrderModule } from "./business/order/order.module";
import { OrderEntity } from "./business/order/entities/order.entity";

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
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
        extra: {
          enableKeepAlive: true,
          keepAliveInitialDelay: 10000,
          connectionLimit: 10,
        },
      }),
    }),
    TypeOrmModule.forFeature([OrderEntity]),
    OrderModule,
  ],
  controllers: [HealthController, ManifestController],
  providers: [{ provide: APP_GUARD, useClass: IntrospectAuthGuard }],
})
export class AppModule {}
