import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { FederationModuleEntity, FederationApplicationEntity } from "./federation.entity";
import { FederationService } from "./federation.service";
import { FederationController, BrowserShellController, NodeShellController } from "./federation.controller";
@Module({
    imports: [
        TypeOrmModule.forFeature([FederationModuleEntity, FederationApplicationEntity]),
        AuthModule,
        ServiceOpsModule,
    ],
    providers: [FederationService],
    controllers: [FederationController, BrowserShellController, NodeShellController],
})
export class FederationModule {}
