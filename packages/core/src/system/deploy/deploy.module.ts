import { Module } from "@nestjs/common";
import { createRepositoryProvider } from "@mosaic-base/repository-provider";
import { TypeOrmModule } from "@nestjs/typeorm";
import { PermModule } from "../perm/perm.module";
import { SecretsModule } from "../secrets/secrets.module";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { DeployController } from "./deploy.controller";
import { DeployTargetService } from "./targets/deploy-target.service";
import { CodeSourceService } from "./codesource/code-source.service";
import { ForgeProvider } from "./codesource/forge-provider";
import { AppRegistrationService } from "./apps/app-registration.service";
import { ApplicationRuntimeControlService } from "./apps/application-runtime-control.service";
import { DeploymentOrchestrationService } from "./orchestration/deployment-orchestration.service";
import { DeployIntegrationService } from "./orchestration/integration-gate.service";
import { DeploymentProjectionService } from "./projection/projection.service";
import { DeployHealthService } from "./health/deploy-health.service";
import { DeployHealthEvents } from "./health/deploy-health.events";
import { DeployDriverRegistry } from "./contract/driver-registry";
import { runConsistencySuite } from "./contract/consistency-suite";
import { CoolifyApiDriver } from "./drivers/coolify-driver";
import { fakeCoolifyApi } from "./drivers/testing/fake-coolify-transport";
import { DeployTargetEntity } from "./entities/deploy-target.entity";
import { DeployableAppEntity } from "./entities/deployable-app.entity";
import { DeploymentEntity } from "./entities/deployment.entity";
import { DeployIntegrationEntity } from "./entities/deploy-integration.entity";
import { CodeSourceEntity } from "./entities/code-source.entity";
import { REPOSITORY_ENTITIES } from "./repositories/storage.entity";
import { ManagedRepositoriesService, REPOSITORY_PROVIDER_FACTORY } from "./repositories/managed-repositories.service";
import { ManagedRepositoriesController } from "./repositories/managed-repositories.controller";
import { RepositoryGrantsService } from "./repositories/repository-grants.service";
import { GitHubAppsController } from "./repositories/github-app.controller";
import { GITHUB_APP_CLIENT, githubAppClient, GitHubAppsService } from "./repositories/github-app.service";
import { DeployInput } from "./contract/supplier-contract";

const driverRegistryProvider = {
    provide: DeployDriverRegistry,
    useFactory: async () => {
        const registry = new DeployDriverRegistry();
        // 注册门(设计 D1/D2):实现类先过一致性套件再进表。启动自检用
        // 确定性内存传输跑契约全集,不触网;真实实例的套件实测在接入验收进行。
        const gateReport = await runConsistencySuite(new CoolifyApiDriver(fakeCoolifyApi()), {
            target: { baseUrl: "http://coolify.test", token: "tok-123", config: { projectUuid: "p1", serverUuid: "s1" } },
            unreachableTarget: { baseUrl: "http://unreachable.test", token: "tok-123" },
            failingDeployment: async (driver) => {
                const input: DeployInput = {
                    appName: "boot-gate-broken", envName: "prod",
                    source: { type: "git", url: "https://git.example.com/team/broken.git", branch: "main" },
                    build: { pack: "dockerfile" }, port: 3100,
                    envs: {}, domains: ["broken.example.com"], volumes: [],
                };
                const handle = await driver.ensureApp({ baseUrl: "http://coolify.test", token: "tok-123", config: { projectUuid: "p1", serverUuid: "s1" } }, input);
                const { deploymentRef } = await driver.deploy(
                    { baseUrl: "http://coolify.test", token: "tok-123", config: { projectUuid: "p1", serverUuid: "s1" } },
                    handle, input,
                );
                return { handle, deploymentRef };
            },
        });
        if (!gateReport.passed) {
            throw new Error(`coolify-api driver failed consistency suite at boot: ${gateReport.cases.filter((c) => !c.passed).map((c) => c.name).join("; ")}`);
        }
        registry.registerVerified(new CoolifyApiDriver(), gateReport);
        return registry;
    },
};

@Module({
    imports: [
        TypeOrmModule.forFeature([CodeSourceEntity, DeployTargetEntity, DeployableAppEntity, DeploymentEntity, DeployIntegrationEntity, ...REPOSITORY_ENTITIES]),
        PermModule,
        SecretsModule,
        ServiceOpsModule,
    ],
    providers: [
        driverRegistryProvider,
        DeployTargetService,
        // forge provider:默认 fetchTransport 实例(真实 Gitea/Forgejo v1 API);
        // 测试构造 CodeSourceService 时可注入内存传输的实例。
        { provide: ForgeProvider, useValue: new ForgeProvider() },
        { provide: REPOSITORY_PROVIDER_FACTORY, useValue: createRepositoryProvider },
        { provide: GITHUB_APP_CLIENT, useValue: githubAppClient },
        ManagedRepositoriesService,
        RepositoryGrantsService,
        GitHubAppsService,
        CodeSourceService,
        AppRegistrationService,
        ApplicationRuntimeControlService,
        DeploymentProjectionService,
        DeployIntegrationService,
        DeploymentOrchestrationService,
        DeployHealthEvents,
        DeployHealthService,
    ],
    controllers: [DeployController, ManagedRepositoriesController, GitHubAppsController],
    exports: [
        DeployTargetService, ManagedRepositoriesService, RepositoryGrantsService, AppRegistrationService,
        ApplicationRuntimeControlService, DeploymentOrchestrationService, DeployIntegrationService, DeployHealthService,
    ],
})
export class DeployModule {}
