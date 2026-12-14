import { ApplicationDeliveryApprovalService } from "../deploy/orchestration/application-delivery-approval.service";
import { ApplicationSecretEnrollmentService } from "../deploy/apps/application-secret-enrollment.service";
import { Test } from "@nestjs/testing";
import { ApplicationLifecycleMcpService } from "./application-lifecycle-mcp.service";
import { McpModule } from "./mcp.module";
import { PermModule } from "../perm/perm.module";
import { PermService } from "../perm/perm.service";
import { ManagedRepositoriesService } from "../deploy/repositories/managed-repositories.service";
import { RepositoryGrantsService } from "../deploy/repositories/repository-grants.service";
import { DeployTargetService } from "../deploy/targets/deploy-target.service";
import { AppRegistrationService } from "../deploy/apps/app-registration.service";
import { DeploymentOrchestrationService } from "../deploy/orchestration/deployment-orchestration.service";
import { ApplicationRuntimeControlService } from "../deploy/apps/application-runtime-control.service";

describe("Application lifecycle MCP module assembly", () => {
    it("resolves the real adapter with the PermModule declared by McpModule", async () => {
        const declaredImports = Reflect.getMetadata("imports", McpModule) as unknown[];
        expect(declaredImports).toContain(PermModule);
        const module = await Test.createTestingModule({
            imports: declaredImports.filter(candidate => candidate === PermModule) as any[],
            providers: [
                ApplicationLifecycleMcpService,
                { provide: ApplicationDeliveryApprovalService, useValue: {} },
                { provide: ApplicationSecretEnrollmentService, useValue: {} },
                { provide: ManagedRepositoriesService, useValue: {} },
                { provide: RepositoryGrantsService, useValue: {} },
                { provide: DeployTargetService, useValue: {} },
                { provide: AppRegistrationService, useValue: {} },
                { provide: DeploymentOrchestrationService, useValue: {} },
                { provide: ApplicationRuntimeControlService, useValue: {} },
            ],
        }).compile();

        expect(module.get(ApplicationLifecycleMcpService)).toBeInstanceOf(ApplicationLifecycleMcpService);
        expect(module.get(PermService)).toBeInstanceOf(PermService);
        await module.close();
    });
});
