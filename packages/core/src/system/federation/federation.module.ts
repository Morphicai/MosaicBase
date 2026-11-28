import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { AuthModule } from "../auth/auth.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { DeploymentCompositionService } from './deployment-composition.service';
import { MF_ENTITIES } from "./capability-registry.entity";
import { CapabilityArtifacts } from "./capability-artifacts";
import { CapabilityRegistry } from "./capability-registry.service";
import { AdminCapabilityRegistryController, BrowserCapabilityRegistryController, NodeCapabilityRegistryController } from "./capability-registry.controller";
import { CapabilityIdentity } from "./capability-identity.service";
import { MfNamespace } from "./capability-discovery.entity";
import { CapabilityDiscoveryService } from "./capability-discovery.service";
import { PublicApplicationController } from "./public-application.controller";
@Module({
    imports: [
        TypeOrmModule.forFeature([...MF_ENTITIES, MfNamespace]),
        AuthModule,
        ServiceOpsModule,
    ],
    providers: [DeploymentCompositionService, CapabilityRegistry, CapabilityArtifacts, CapabilityIdentity, CapabilityDiscoveryService],
    controllers: [AdminCapabilityRegistryController, BrowserCapabilityRegistryController, NodeCapabilityRegistryController, PublicApplicationController],
})
export class FederationModule {}
