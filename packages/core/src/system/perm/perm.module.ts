import { Module } from "@nestjs/common";
import { HttpModule } from "@nestjs/axios";
import { ConfigModule } from "@nestjs/config";
import { PermService } from "./perm.service";
import { PermController } from "./perm.controller";

@Module({
    imports: [HttpModule, ConfigModule],
    providers: [PermService],
    controllers: [PermController],
    exports: [PermService],
})
export class PermModule {}
