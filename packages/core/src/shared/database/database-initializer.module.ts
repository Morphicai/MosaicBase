import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { PoolKeepaliveService } from "./pool-keepalive.service";
import { DatabaseInitializerService } from "./database-initializer.service";
import { SeedRunnerService } from "./seed-runner.service";

@Module({
    imports: [ConfigModule],
    providers: [DatabaseInitializerService, PoolKeepaliveService, SeedRunnerService],
    exports: [DatabaseInitializerService, SeedRunnerService],
})
export class DatabaseInitializerModule {}
