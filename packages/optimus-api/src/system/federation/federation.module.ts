import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { FederationModuleEntity, FederationApplicationEntity, FederationRevisionState } from "./federation.entity";
import { FederationService } from "./federation.service";
import { FederationController, BrowserShellController, NodeShellController } from "./federation.controller";
import { DeploymentCompositionService } from './deployment-composition.service';
@Module({
    imports: [
        TypeOrmModule.forFeature([FederationModuleEntity, FederationApplicationEntity, FederationRevisionState]),
        AuthModule,
        ServiceOpsModule,
    ],
    providers: [FederationService, DeploymentCompositionService],
    controllers: [FederationController, BrowserShellController, NodeShellController],
})
export class FederationModule {}
