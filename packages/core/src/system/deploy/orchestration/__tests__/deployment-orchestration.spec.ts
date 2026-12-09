import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { DeploymentOrchestrationService } from "../deployment-orchestration.service";
import { DeployIntegrationService } from "../integration-gate.service";
import { DeploymentProjectionService } from "../../projection/projection.service";
import { DeployTargetService } from "../../targets/deploy-target.service";
import { AppRegistrationService } from "../../apps/app-registration.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployIntegrationEntity } from "../../entities/deploy-integration.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { FakeDeployDriver } from "../../contract/fake-driver";
import { ApplicationDeclarationEntity } from "../../../service-ops/manifest/application-declaration.entity";
import { ApplicationDiscoveryService } from "../../../service-ops/manifest/application-discovery.service";
import { ServiceRegistryEntity } from "../../../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../../../service-ops/service-registry.service";
import { digestDeploymentIdentity } from "../../../service-ops/manifest/deployment-identity";
import { DeployInput } from "../../contract/supplier-contract";

/**
 * Gate-2 最小闭环语义测试(对照 review-baseline Gate-2):
 * 触发→healthy→待审批→批准→目录接线;fail-closed;挂起态两路;
 * volumes 删减确认;deploy:{env}:{app} 隔离;构建失败摘要;无 diff 不过闸。
 */

const MANIFEST = `name: member-points
domains:
  prod: points.example.com
services:
  - key: web
    source: { type: git, url: https://git.example.com/team/member-points.git, branch: main }
    build: { pack: dockerfile }
    port: 3100
    healthCheck: /healthz
    volumes:
      - { name: data, mount: /app/data }
env:
  DATABASE_URL:     { kind: secret, required: true }
  INTERNAL_TOKEN:   { kind: generate }
  PAGE_SIZE:        { kind: value, default: "20" }
  OPENAI_API_KEY:   { kind: ref, name: "ai-providers/OPENAI_API_KEY" }
`;

function fakeSecrets() {
    const store = new Map<string, string>();
    return {
        store,
        service: {
            resolve: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                if (value === undefined) throw new NotFoundException("SECRET_NOT_FOUND");
                return value;
            },
            writeInternal: async (ref: string, env: string, value: string) => {
                store.set(`${ref}|${env}`, value);
                return { version: 1 };
            },
        } as never,
    };
}

function fakePerms() {
    const state: { codes: string[] } = { codes: [] };
    return {
        state,
        service: {
            findUserPermissionCodes: async () => state.codes,
        } as never,
    };
}

const logService = { createLog: async () => null } as never;
const actor = { id: "1" };

describe("DeploymentOrchestrationService(Gate-2 语义)", () => {
    let connection: Connection;
    let secrets: ReturnType<typeof fakeSecrets>;
    let perms: ReturnType<typeof fakePerms>;
    let directory: ServiceRegistryService;
    let registry: DeployDriverRegistry;
    let recordedInputs: DeployInput[];
    let orchestration: DeploymentOrchestrationService;
    let gate: DeployIntegrationService;
    let registration: AppRegistrationService;
    let targetService: DeployTargetService;
    let targetId: string;

    beforeEach(async () => {
        connection = await createConnection({
            name: `deploy-orch-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [DeployTargetEntity, DeployableAppEntity, CodeSourceEntity, DeploymentEntity, DeployIntegrationEntity, ServiceRegistryEntity, ApplicationDeclarationEntity],
            synchronize: true,
        });
        secrets = fakeSecrets();
        perms = fakePerms();
        directory = new ServiceRegistryService(connection.getRepository(ServiceRegistryEntity), {} as any);
        // 记录注入的 DeployInput(断言「域名只含已批准/登记集合」「ref 按需注入」)。
        const recording = new (class extends FakeDeployDriver {
            readonly inputs: DeployInput[] = [];
            deploy(t: never, h: never, input: DeployInput) {
                this.inputs.push(input);
                return super.deploy(t, h, input);
            }
        })();
        registry = new DeployDriverRegistry(recording);
        recordedInputs = recording.inputs;

        const targetRepo = connection.getRepository(DeployTargetEntity);
        const appRepo = connection.getRepository(DeployableAppEntity);
        const deploymentRepo = connection.getRepository(DeploymentEntity);
        const integrationRepo = connection.getRepository(DeployIntegrationEntity);

        targetService = new DeployTargetService(targetRepo as never, deploymentRepo as never, registry, secrets.service, logService);
        const projection = new DeploymentProjectionService(deploymentRepo, { pollTimeoutMs: 1000 });
        const discovery = new ApplicationDiscoveryService(connection.getRepository(ApplicationDeclarationEntity), directory);
        jest.spyOn(discovery, "observe").mockResolvedValue(undefined);
        gate = new DeployIntegrationService(integrationRepo, directory, logService, discovery);
        const sourceRepo = connection.getRepository(CodeSourceEntity);
        await sourceRepo.save({ name: "legacy", kind: "git-url", configJson: "{}" });
        registration = new AppRegistrationService(appRepo as never, logService, sourceRepo, gate);
        orchestration = new DeploymentOrchestrationService(
            appRepo as never, targetRepo as never, deploymentRepo as never,
            registry, secrets.service, gate, projection, targetService, perms.service, logService,
        );

        const target = await targetService.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok",
        }) as { targetId: string };
        targetId = target.targetId;

        // 引用注入与 secret 填值的准备。
        secrets.store.set("ai-providers/OPENAI_API_KEY|prod", "sk-injected");
        secrets.store.set("ai-providers/OTHER_KEY|prod", "sk-should-not-leak");
    });

    afterEach(async () => { await connection?.close(); });

    async function registerApp(manifestYaml = MANIFEST) {
        return registration.register(actor, {
            codeSourceId: "1",
            repoRef: "https://git.example.com/team/member-points.git",
            manifestYaml,
        }) as Promise<{ appId: string; name: string; manifestDigest: string }>;
    }

    it("binds a reusable repository to the manifest without requiring a second URL", async () => {
        const src = await connection.getRepository(CodeSourceEntity).save({
            name: "reusable", kind: "git-url",
            configJson: JSON.stringify({ releaseAddress: "https://git.example.com/team/member-points.git" }),
        });
        const app = await registration.register(actor, { codeSourceId: src.codeSourceId, manifestYaml: MANIFEST });
        expect(app.repoRef).toBe("https://git.example.com/team/member-points.git");
        await expect(registration.syncManifest(actor, app.appId, MANIFEST.replace("member-points.git", "other.git")))
            .rejects.toThrow("RELEASE_SOURCE_MISMATCH");
    });

    it("rejects a stale confirmation or a source change on an existing Coolify app", async () => {
        perms.state.codes = ["deploy:prod:member-points"];
        const app = await registerApp();
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId, manifestDigest: "stale" }))
            .rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
        await connection.getRepository(DeployTargetEntity).update(targetId, { driverKey: "coolify-api" });
        const deployments = connection.getRepository(DeploymentEntity);
        await deployments.save({
            appId: app.appId, targetId, envName: "prod", supplierAppId: "previous",
            manifestSnapshotJson: (await registration.get(app.appId)).manifestJson, attemptPhase: "healthy",
        });
        const changed = await registration.syncManifest(actor, app.appId, MANIFEST.replace("branch: main", "branch: stable"));
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId, manifestDigest: changed.manifestDigest }))
            .rejects.toThrow("DEPLOY_TARGET_CONFIGURATION_UNSUPPORTED");
        expect(await deployments.count()).toBe(1);
    });

    async function fillSecret(appId: string) {
        await orchestration.setSecretEnvValue(actor, appId, "prod", "DATABASE_URL", "sqlite:////app/data/app.db");
    }

    async function approveCandidate(app: DeployableAppEntity) {
        const row = await gate.find(app.appId, "prod");
        return gate.approve(actor, app, "prod", String(row!.deployedAttemptId));
    }

    async function deployForRemoval() {
        perms.state.codes = ["deploy:prod:member-points"];
        const app = await registerApp();
        await fillSecret(app.appId);
        const { deployment } = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(deployment.attemptPhase).toBe("healthy");
        return { app, deployment, key: "deploy-member-points-prod" };
    }

    it.each([false, true])("removes only its pending directory, even when the target was already removed: %s", async targetRemoved => {
        const { app, deployment, key } = await deployForRemoval();
        const directoryRow = await directory.getRawByKey(key);
        expect(directoryRow).toBeTruthy();
        await directory.upsert("manual-mosaic-app", { name: "Manual", baseUrl: "https://manual.example.com", enabled: true, entryType: "none" }, "test", { expectedRevision: 0 });
        if (targetRemoved) await targetService.remove(actor, targetId);

        await expect(registration.remove(actor, app.appId)).resolves.toEqual({ removed: true, removedDirectoryCount: 1 });
        expect(await directory.getRawByKey(key)).toBeFalsy();
        expect(await directory.getRawByKey("manual-mosaic-app")).toBeTruthy();
        expect(await connection.getRepository(ApplicationDeclarationEntity).findOne(directoryRow!.id)).toBeFalsy();
        expect(await gate.listForApp(app.appId)).toEqual([]);
        expect((await orchestration.history(app.appId)).map(row => row.deploymentId)).toEqual(targetRemoved ? [] : [deployment.deploymentId]);
        await expect(gate.getOrCreate(app.appId, "prod")).rejects.toThrow("APP_NOT_FOUND");
    });

    it("keeps the directory and application if already integrated, even when it was disabled", async () => {
        const { app, key } = await deployForRemoval();
        const service = await directory.getRawByKey(key);
        await connection.getRepository(ApplicationDeclarationEntity).update(service!.id, { activeFingerprint: "a".repeat(64) });
        await connection.getRepository(ServiceRegistryEntity).update(service!.id, { enabled: false });

        await expect(registration.remove(actor, app.appId)).rejects.toThrow("DEPLOYMENT_APPLICATION_INTEGRATED");
        expect(await registration.get(app.appId)).toBeTruthy();
        expect(await directory.getRawByKey(key)).toBeTruthy();
        expect(await gate.find(app.appId, "prod")).toBeTruthy();
    });

    it("refuses active releases and preserves a manually registered service with a reused key", async () => {
        const { app, deployment, key } = await deployForRemoval();
        const deployments = connection.getRepository(DeploymentEntity);
        await deployments.update(deployment.deploymentId, { activeKey: `${app.appId}:prod` });
        await expect(registration.remove(actor, app.appId)).rejects.toThrow("DEPLOYMENT_APP_REMOVAL_IN_PROGRESS");
        await deployments.update(deployment.deploymentId, { activeKey: null });
        const service = await directory.getRawByKey(key);
        await connection.getRepository(ApplicationDeclarationEntity).delete(service!.id);
        await connection.getRepository(ServiceRegistryEntity).update(service!.id, { manifestVersion: null });

        await expect(registration.remove(actor, app.appId)).resolves.toEqual({ removed: true, removedDirectoryCount: 0 });
        expect(await directory.getRawByKey(key)).toBeTruthy();
    });

    it("does not recreate an application deleted while an environment edit was in progress", async () => {
        const app = await registerApp();
        const stale = await registration.get(app.appId);
        await registration.remove(actor, app.appId);
        jest.spyOn(registration, "get").mockResolvedValueOnce(stale);
        await expect(registration.setEnvOverrides(actor, app.appId, "prod", { PAGE_SIZE: "50" })).rejects.toThrow("APP_NOT_FOUND");
        expect(await connection.getRepository(DeployableAppEntity).findOne(app.appId)).toBeFalsy();
    });

    it("registers a healthy attempt for discovery without granting platform access", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);

        const first = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(first.deployment.state).toBe("healthy");
        // 部署即暴露:登记域名已下发供应商
        expect(recordedInputs[0].domains).toEqual(["points.example.com"]);
        // ref 按需注入:只含被引用键,同组其它键不出现
        expect(recordedInputs[0].envs.OPENAI_API_KEY).toBe("sk-injected");
        expect(JSON.stringify(recordedInputs[0].envs)).not.toContain("sk-should-not-leak");
        // generate 态自动生成
        expect(recordedInputs[0].envs.INTERNAL_TOKEN).toMatch(/^[0-9a-f]{48}$/);
        expect(first.integration.state).toBe("pending");
        const service = await directory.getRawByKey("deploy-member-points-prod");
        expect(service).toMatchObject({ enabled: true, scope: null, grants: [], baseUrl: "http://points.example.com" });
        const identity = recordedInputs[0].envs.MOSAIC_DEPLOYMENT_IDENTITY;
        expect(identity).toMatch(/^[a-f0-9]{64}$/);
        const source = await connection.getRepository(ApplicationDeclarationEntity)
            .createQueryBuilder("a").addSelect("a.runtimeProof").where("a.serviceId = :id", { id: service!.id }).getOne();
        expect(source).toMatchObject({ deploymentAttempt: String(first.deployment.deploymentId),
            runtimeProof: digestDeploymentIdentity(identity), error: "APPLICATION_SOURCE_UNVERIFIED" });
        const appRow = await registration.get(app.appId);
        expect((await approveCandidate(appRow)).state).toBe("approved");
        expect((await directory.getRawByKey(service!.key))?.grants).toEqual([]);
    });

    it("无 diff 不过闸:重复部署保持 approved", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        const appRow = await connection.getRepository(DeployableAppEntity).findOne({ where: { appId: app.appId } });
        await approveCandidate(appRow!);

        const again = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(again.integration.state).toBe("approved");
    });

    it("volumes 删减触发部署前强制确认", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });

        const noVolumes = MANIFEST.replace("    volumes:\n      - { name: data, mount: /app/data }\n", "");
        await registration.syncManifest(actor, app.appId, noVolumes);
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({
                response: { message: "CONFIRM_VOLUMES_REMOVAL", code: "CONFIRM_VOLUMES_REMOVAL", volumes: ["data"] },
            });
        const result = await orchestration.triggerDeploy(actor, {
            appId: app.appId, envName: "prod", targetId, confirmVolumesRemoved: true,
        });
        expect(result.deployment.state).toBe("healthy");
    });

    it("deploy:{env}:{app} 跨应用与跨环境隔离", async () => {
        const app = await registerApp();
        const other = await registerApp(MANIFEST.replace("name: member-points", "name: other-app")
            .replace("prod: points.example.com", "prod: other.example.com"));
        await fillSecret(app.appId);
        await orchestration.setSecretEnvValue(actor, other.appId, "prod", "DATABASE_URL", "x");

        perms.state.codes = ["deploy:prod:member-points"];
        await expect(orchestration.triggerDeploy(actor, { appId: other.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({ response: { message: "PERMISSION_DENIED" } });
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "staging", targetId }))
            .rejects.toMatchObject({ response: { message: "PERMISSION_DENIED" } });

        perms.state.codes = ["deploy:prod:*"];
        const result = await orchestration.triggerDeploy(actor, { appId: other.appId, envName: "prod", targetId });
        expect(result.deployment.state).toBe("healthy");
    });

    it("构建失败:投影 failed 且失败摘要可见", async () => {
        const app = await registerApp(MANIFEST.replace(
            "  OPENAI_API_KEY:",
            "  FAKE_FAIL_BUILD:  { kind: value, default: \"1\" }\n  OPENAI_API_KEY:",
        ));
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        const result = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(result.deployment.state).toBe("failed");
        expect(result.failureSummary).not.toBeNull();
        expect(result.failureSummary!.tail.length).toBeGreaterThan(0);
    });

    it("does not promote a queued or failed attempt when the previous version is healthy", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const input = { appId: app.appId, envName: "prod", targetId };
        const first = await orchestration.triggerDeploy(actor, input);
        const appRow = await registration.get(app.appId);
        await approveCandidate(appRow);
        await registration.syncManifest(actor, app.appId, MANIFEST.replace(
            "  OPENAI_API_KEY:", '  FAKE_FAIL_BUILD:  { kind: value, default: "1" }\n  OPENAI_API_KEY:',
        ));
        const driver = registry.get("fake")!;
        const runtime = jest.spyOn(driver, "readStatus").mockResolvedValue({ state: "healthy", checkedAt: new Date() });
        jest.spyOn(driver, "readDeployment").mockResolvedValueOnce({ state: "queued" }).mockResolvedValueOnce({ state: "failed" });
        const second = await orchestration.triggerDeploy(actor, input);
        expect(second.deployment).toMatchObject({ attemptPhase: "queued", state: "unknown" });
        expect(second.deployment.deploymentId).not.toBe(first.deployment.deploymentId);
        expect(runtime).not.toHaveBeenCalled();
        await expect(orchestration.triggerDeploy(actor, input)).rejects.toMatchObject({ response: { message: "DEPLOYMENT_IN_PROGRESS" } });
        await orchestration.pollActiveDeployments();
        const rows = await orchestration.history(app.appId);
        expect(rows.map(d => d.attemptPhase)).toEqual(["failed", "healthy"]);
        expect(rows[0].failureSummary.tail.length).toBeGreaterThan(0);
        expect(runtime).not.toHaveBeenCalled();
        expect(String((await gate.find(app.appId, "prod"))?.deployedAttemptId)).toBe(String(first.deployment.deploymentId));
        expect(await directory.getRawByKey("deploy-member-points-prod")).toMatchObject({ enabled: true, grants: [] });
    });

    it("approves the healthy snapshot and rejects decisions once a newer candidate replaces it", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const input = { appId: app.appId, envName: "prod", targetId };
        const first = await orchestration.triggerDeploy(actor, input);
        const changed = MANIFEST.replace("prod: points.example.com", "prod: [points.example.com, next.example.com]");
        await registration.syncManifest(actor, app.appId, changed);
        const newRegistration = await registration.get(app.appId);
        const approved = await gate.approve(actor, newRegistration, "prod", String(first.deployment.deploymentId));
        expect(approved.domainsApproved.prod).toEqual(["points.example.com"]);
        const second = await orchestration.triggerDeploy(actor, input);
        expect(second.integration.pendingReason).toMatchObject({ domainsAdded: ["next.example.com"] });
        expect(recordedInputs[1].domains).toEqual(["points.example.com"]);
        expect(recordedInputs[1].envs.MOSAIC_DEPLOYMENT_IDENTITY).not.toBe(recordedInputs[0].envs.MOSAIC_DEPLOYMENT_IDENTITY);
        await expect(gate.approve(actor, newRegistration, "prod", String(first.deployment.deploymentId)))
            .rejects.toMatchObject({ response: { message: "STALE_DEPLOYMENT_APPROVAL" } });
        expect((await approveCandidate(newRegistration)).domainsApproved.prod).toEqual(["points.example.com", "next.example.com"]);
    });

    it("secret 未填值:部署前明确报错,不发供应商", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({ response: { message: "SECRET_VALUE_MISSING:DATABASE_URL" } });
        expect(recordedInputs).toHaveLength(0);
    });

    it("域名全实例唯一性预检:冲突前置报错", async () => {
        await registerApp();
        // 同域名换应用名再注册 → DOMAIN_CONFLICT(清单随载荷)
        await expect(registerApp(MANIFEST
            .replace("name: member-points", "name: another-app"))).rejects.toMatchObject({
            response: {
                message: "DOMAIN_CONFLICT",
                code: "DOMAIN_CONFLICT",
                conflicts: [expect.stringContaining("points.example.com")],
            },
        });
    });

    it("recovers concurrent MCP commands before and after supplier submission without duplicate writes", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const driver = registry.get("fake")!;
        const ensure = jest.spyOn(driver, "ensureApp");
        const originalDeploy = driver.deploy.bind(driver);
        let supplierStarted!: () => void;
        const started = new Promise<void>(resolve => { supplierStarted = resolve; });
        let releaseSupplier!: () => void;
        const release = new Promise<void>(resolve => { releaseSupplier = resolve; });
        const deploy = jest.spyOn(driver, "deploy").mockImplementation(async (target, handle, input) => {
            supplierStarted();
            await release;
            return originalDeploy(target, handle, input);
        });
        const input = { appId: app.appId, envName: "prod", targetId, manifestDigest: app.manifestDigest,
            clientCommandId: "123e4567-e89b-42d3-a456-426614174001", deferProjection: true };
        const firstPromise = orchestration.triggerDeploy(actor, input);
        await started;
        const persisted = await connection.getRepository(DeploymentEntity).findOne({ clientCommandId: input.clientCommandId });
        expect(persisted).toMatchObject({ attemptPhase: "submitting", startedBy: actor.id });
        const duplicate = await orchestration.triggerDeploy(actor, input);
        expect(duplicate.deployment.deploymentId).toBe(persisted!.deploymentId);
        releaseSupplier();
        const first = await firstPromise;
        expect(first.deployment).toMatchObject({ attemptPhase: "queued", clientCommandId: input.clientCommandId });
        expect(ensure).toHaveBeenCalledTimes(1);
        expect(deploy).toHaveBeenCalledTimes(1);

        for (const phase of ["submitting", "supplier-ref", "queued", "unknown"] as const) {
            await connection.getRepository(DeploymentEntity).update(first.deployment.deploymentId, {
                attemptPhase: phase === "queued" ? "queued" : phase === "submitting" ? "submitting" : "unknown",
                supplierAppId: phase === "submitting" ? null : "fake-member-points-prod",
                supplierDeploymentRef: phase === "queued" || phase === "unknown" ? "supplier-deployment-ref" : null,
                activeKey: phase === "submitting" || phase === "queued" ? `${app.appId}:prod` : null,
                isDeploying: phase === "submitting" || phase === "queued",
            });
            const recovered = await Promise.all([orchestration.triggerDeploy(actor, input), orchestration.triggerDeploy(actor, input)]);
            expect(recovered.map(item => item.deployment.deploymentId)).toEqual([first.deployment.deploymentId, first.deployment.deploymentId]);
        }
        expect(ensure).toHaveBeenCalledTimes(1);
        expect(deploy).toHaveBeenCalledTimes(1);
        await expect(orchestration.triggerDeploy(actor, { ...input, confirmVolumesRemoved: true }))
            .rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
    });

    it("keeps command recovery distinct from active-release conflicts and enforces the target grant", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const base = { appId: app.appId, envName: "prod", targetId, manifestDigest: app.manifestDigest, deferProjection: true };
        await orchestration.triggerDeploy(actor, { ...base, clientCommandId: "123e4567-e89b-42d3-a456-426614174001" });
        const driver = registry.get("fake")!;
        const deploy = jest.spyOn(driver, "deploy");
        await expect(orchestration.triggerDeploy(actor, { ...base, clientCommandId: "123e4567-e89b-42d3-a456-426614174002" }))
            .rejects.toThrow("DEPLOYMENT_IN_PROGRESS");
        expect(deploy).not.toHaveBeenCalled();

        const other = await registerApp(MANIFEST.replace("name: member-points", "name: grant-app")
            .replace("prod: points.example.com", "prod: grant.example.com"));
        await orchestration.setSecretEnvValue(actor, other.appId, "prod", "DATABASE_URL", "x");
        perms.state.codes = ["deploy:prod:*"];
        (orchestration as any).repositoryGrants = { resolveReleaseSource: jest.fn(async () => { throw new Error("MANAGED_REPOSITORY_GRANT_REQUIRED"); }) };
        await expect(orchestration.triggerDeploy(actor, { appId: other.appId, envName: "prod", targetId,
            manifestDigest: other.manifestDigest, clientCommandId: "123e4567-e89b-42d3-a456-426614174003", deferProjection: true }))
            .rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        expect(deploy).not.toHaveBeenCalled();
        expect(await connection.getRepository(DeploymentEntity).count({ appId: other.appId })).toBe(0);
    });

    it("returns an unknown submitted attempt after a lost supplier response and never replays it", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const driver = registry.get("fake")!;
        const deploy = jest.spyOn(driver, "deploy").mockRejectedValue(new Error("response lost"));
        const input = { appId: app.appId, envName: "prod", targetId, manifestDigest: app.manifestDigest,
            clientCommandId: "123e4567-e89b-42d3-a456-426614174001", deferProjection: true };
        const submitted = await orchestration.triggerDeploy(actor, input);
        expect(submitted.deployment).toMatchObject({ attemptPhase: "unknown", isDeploying: false });
        expect((await orchestration.triggerDeploy(actor, input)).deployment.deploymentId).toBe(submitted.deployment.deploymentId);
        expect(deploy).toHaveBeenCalledTimes(1);
    });

    it("groups target attempts with environment integration and preserves the last healthy attempt", async () => {
        const app = await registerApp();
        await gate.getOrCreate(app.appId, "prod", actor.id);
        const secondTarget = await targetService.create(actor, { name: "second", driverKey: "fake", baseUrl: "fake://second", credentialToken: "tok" });
        const store = connection.getRepository(DeploymentEntity);
        const healthy = await store.save(store.create({ appId: app.appId, targetId, envName: "prod", attemptPhase: "healthy", state: "healthy",
            manifestDigest: app.manifestDigest, startedBy: actor.id, clientCommandId: "123e4567-e89b-42d3-a456-426614174001" }));
        const failed = await store.save(store.create({ appId: app.appId, targetId, envName: "prod", attemptPhase: "failed", state: "failed",
            manifestDigest: app.manifestDigest, startedBy: actor.id, clientCommandId: "123e4567-e89b-42d3-a456-426614174002" }));
        const queued = await store.save(store.create({ appId: app.appId, targetId: secondTarget.targetId, envName: "prod", attemptPhase: "queued", state: "unknown",
            activeKey: `${app.appId}:prod`, manifestDigest: app.manifestDigest, startedBy: "other-user", clientCommandId: "123e4567-e89b-42d3-a456-426614174003" }));
        const status = await orchestration.applicationStatusForMcp({ appId: app.appId });
        expect(status.environments).toHaveLength(2);
        expect(status.environments.every(group => group.targetId)).toBe(true);
        const primary = status.environments.find(group => group.targetId === String(targetId))!;
        expect(primary.latestAttempt.deploymentId).toBe(failed.deploymentId);
        expect(primary.latestHealthy.deploymentId).toBe(healthy.deploymentId);
        expect(primary.integration).toMatchObject({ state: "pending" });
        expect(status.environments.find(group => group.targetId === String(secondTarget.targetId))!.latestAttempt.deploymentId).toBe(queued.deploymentId);
        expect((await orchestration.applicationStatusForMcp({ appId: app.appId, envName: "staging" })).environments).toEqual([]);
        expect((await orchestration.historyForMcp({ appId: app.appId, limit: 2 })).map(row => row.deploymentId)).toEqual([queued.deploymentId, failed.deploymentId]);
        expect((await orchestration.getForMcp(actor, { commandId: healthy.clientCommandId! })).deploymentId).toBe(healthy.deploymentId);
        await expect(orchestration.getForMcp(actor, { commandId: queued.clientCommandId! })).rejects.toThrow("DEPLOYMENT_NOT_FOUND");
    });

    it("Target 停用/失联:部署操作明确报错", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        await targetService.disable(actor, targetId);
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({ response: { message: "TARGET_DISABLED" } });
        await targetService.enable(actor, targetId);
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { lastProbeOk: false });
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({ response: { message: "TARGET_UNREACHABLE" } });
    });
});
