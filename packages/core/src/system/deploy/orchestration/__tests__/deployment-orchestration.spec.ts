import { ApplicationDeliveryApprovalService } from "../application-delivery-approval.service";
import { parseAppManifest } from "../../manifest/manifest";
import { MfNamespace } from "../../../federation/capability-discovery.entity";
import { ApplicationSecretEnrollmentEntity } from "../../entities/application-secret-enrollment.entity";
import { ApplicationDeliveryDirectory1797900000000 } from "../../../../migrations/1797900000000-ApplicationDeliveryDirectory";
import "reflect-metadata";
import { createHash } from "node:crypto";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { createDatabaseConfig } from "@mosaic-base/database-config";
import { DeploymentOrchestrationService } from "../deployment-orchestration.service";
import { catalogKey, DeployIntegrationService } from "../integration-gate.service";
import { DeploymentProjectionService } from "../../projection/projection.service";
import { DeployTargetService } from "../../targets/deploy-target.service";
import { AppRegistrationService, normalizeManagedManifest } from "../../apps/app-registration.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { CodeSourceEntity } from "../../entities/code-source.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployIntegrationEntity } from "../../entities/deploy-integration.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { FakeDeployDriver } from "../../contract/fake-driver";
import { ApplicationDeclarationEntity } from "../../../service-ops/manifest/application-declaration.entity";
import { ApplicationDiscoveryService, DEPLOYMENT_IDENTITY_HEADER } from "../../../service-ops/manifest/application-discovery.service";
import { ServiceRegistryEntity } from "../../../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../../../service-ops/service-registry.service";
import { DEPLOYMENT_IDENTITY_ENV, digestDeploymentIdentity } from "../../../service-ops/manifest/deployment-identity";
import { ServiceEventEntity } from "../../../service-ops/entities/service-event.entity";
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
            readVersionedInternal: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                return value === undefined ? null : { revision: value, value };
            },
            internalActiveValue: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                return value === undefined ? null : { valueId: value };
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
            findUserPermissionCodes: async () => ["platform:deploy:write", ...state.codes],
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
    let discovery: ApplicationDiscoveryService;
    let registry: DeployDriverRegistry;
    let recordedInputs: DeployInput[];
    let orchestration: DeploymentOrchestrationService;
    let gate: DeployIntegrationService;
    let registration: AppRegistrationService;
    let discovery: ApplicationDiscoveryService;
    let targetService: DeployTargetService;
    let targetId: string;

    beforeEach(async () => {
        connection = await createConnection({
            ...createDatabaseConfig({ entities: [], synchronize: true }),
            name: `deploy-orch-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [ApplicationSecretEnrollmentEntity, DeployTargetEntity, DeployableAppEntity, CodeSourceEntity, DeploymentEntity, DeployIntegrationEntity, ServiceRegistryEntity, ApplicationDeclarationEntity, ServiceEventEntity, MfNamespace],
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
        discovery = new ApplicationDiscoveryService(connection.getRepository(ApplicationDeclarationEntity), directory);
        jest.spyOn(discovery, "observe").mockResolvedValue(undefined);
        gate = new DeployIntegrationService(integrationRepo, directory, logService, discovery);
        const sourceRepo = connection.getRepository(CodeSourceEntity);
        await sourceRepo.save({ name: "legacy", kind: "git-url", configJson: "{}" });
        registration = new AppRegistrationService(appRepo as never, logService, sourceRepo, gate, perms.service);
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

    it.each([false, true])("uses an explicit port and HTTP scheme independently of Coolify domains (with proxy: %s)", async withProxy => {
        perms.state.codes = ["deploy:prod:*"];
        const yaml = withProxy ? MANIFEST.replace("services:", "origins: { prod: 'https://app:8443' }\nservices:")
            : MANIFEST.replace("domains:\n  prod: points.example.com", "origins: { prod: 'https://app:8443' }");
        const app = await registerApp(yaml);
        await fillSecret(app.appId);
        const input = { appId: app.appId, targetId, envName: "prod", manifestDigest: app.manifestDigest };
        const driver = registry.get("fake")!;
        const supplierUrl = jest.spyOn(driver, "readUrl").mockResolvedValue("https://supplier.example.test");
        const fetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
        try {
            expect(await orchestration.previewOrigins(actor, input)).toEqual({
                origin: "https://app:8443", domains: withProxy ? ["points.example.com"] : [], manifestDigest: app.manifestDigest,
            });
            // The preview is bound to the declaration snapshot: a caller expecting another digest is refused with the
            // same code the deploy submit uses, and the preview never mixes a caller baseline with the stored one.
            await expect(orchestration.previewOrigins(actor, { ...input, manifestDigest: "0".repeat(64) })).rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
            // Without an expected digest the preview is still answered and ECHOES the digest it was computed for.
            const { manifestDigest, ...unbound } = input;
            expect(await orchestration.previewOrigins(actor, unbound)).toMatchObject({ manifestDigest, origin: "https://app:8443" });
            expect(fetch).not.toHaveBeenCalled();
            const queued = await orchestration.triggerDeploy(actor, { ...input, deferProjection: true });
            expect(queued.deployment.attemptPhase).toBe("queued");
            expect(fetch).not.toHaveBeenCalled();
            const { deployment } = await orchestration.refreshProjection(actor, queued.deployment.deploymentId);
            expect(deployment).toMatchObject({ attemptPhase: "healthy", resolvedUrl: "https://app:8443", privateOriginUrl: "https://app:8443" });
            expect(fetch).toHaveBeenCalledWith("https://app:8443/healthz", expect.objectContaining({ redirect: "error" }));
            expect(supplierUrl).not.toHaveBeenCalled();
            expect(recordedInputs[0].domains).toEqual(withProxy ? ["points.example.com"] : []);
            expect(await directory.getRawByKey(catalogKey(app.appId, "prod"))).toMatchObject({ baseUrl: "https://app:8443" });
            expect(JSON.stringify(await registration.list())).not.toContain("https://app:8443");
            perms.state.codes = [];
            expect((await orchestration.history(app.appId, actor))[0]).toMatchObject({ privateOriginUrl: null, resolvedUrl: null });
            await expect(orchestration.previewOrigins(actor, input)).rejects.toThrow("PERMISSION_DENIED");
            // Authorization is checked BEFORE the digest: without the environment permission a caller cannot probe
            // which digest is current, even by supplying a deliberately wrong one.
            await expect(orchestration.previewOrigins(actor, { ...input, manifestDigest: "0".repeat(64) })).rejects.toThrow("PERMISSION_DENIED");
        } finally { fetch.mockRestore(); supplierUrl.mockRestore(); }
    });

    it("keeps the old approved route through health and identity failures, then switches only on approval", async () => {
        perms.state.codes = ["deploy:prod:*"];
        const oldOrigin = "http://old-app:8080";
        const newOrigin = "http://[fd00::42]:9090";
        const yaml = MANIFEST.replace("domains:\n  prod: points.example.com", `origins: { prod: '${oldOrigin}' }`);
        const app = await registerApp(yaml);
        await fillSecret(app.appId);
        const key = catalogKey(app.appId, "prod");
        let unhealthy = false;
        let wrongIdentity = false;
        const fetch = jest.spyOn(globalThis, "fetch").mockImplementation(async url => {
            if (String(url).endsWith("/healthz")) return new Response(null, { status: unhealthy ? 503 : 204 });
            const identity = wrongIdentity ? "0".repeat(64) : recordedInputs.at(-1)!.envs[DEPLOYMENT_IDENTITY_ENV];
            return new Response(JSON.stringify({ manifestVersion: 2, appKey: "points", name: "Points",
                entries: [{ id: "points", type: "page", pathPattern: "/points/*" }] }),
                { headers: { [DEPLOYMENT_IDENTITY_HEADER]: identity } });
        });
        const approve = async () => {
            const status = await discovery.status(key);
            return discovery.approve(key, {
                expectedServiceId: status.serviceId, expectedRevision: status.serviceRevision,
                expectedSourceRevision: status.sourceRevision, expectedDeploymentAttempt: status.deploymentAttempt,
                expectedFingerprint: status.candidate?.integrationFingerprint ?? "", grants: [],
            }, actor.id);
        };
        try {
            const input = { appId: app.appId, targetId, envName: "prod", manifestDigest: app.manifestDigest };
            const launch = await orchestration.triggerDeploy(actor, input);
            expect(launch.deployment.attemptPhase).toBe("healthy");
            jest.mocked(discovery.observe).mockRestore();
            const owner = (await directory.getRawByKey(key))!;
            // Use a distinct persisted clock tick for fresh identity evidence.
            await new Promise(resolve => setTimeout(resolve, 1100));
            await discovery.observe(owner.id);
            await approve();

            const change = await registration.syncManifest(actor, app.appId, yaml.replace(oldOrigin, newOrigin));
            unhealthy = true;
            const { deployment } = await orchestration.triggerDeploy(actor, { ...input, manifestDigest: change.manifestDigest });
            expect(deployment).toMatchObject({ attemptPhase: "verifying", originFailureCode: "DEPLOYMENT_ORIGIN_HEALTH_FAILED" });
            const route = () => connection.getRepository(ServiceRegistryEntity).findOne({ where: { declarationOwnerId: owner.id } });
            expect(await route()).toMatchObject({ enabled: true, baseUrl: oldOrigin });
            expect((await gate.find(app.appId, "prod"))?.deployedAttemptId).toBe(launch.deployment.deploymentId);
            unhealthy = false;
            wrongIdentity = true;
            await orchestration.refreshProjection(actor, deployment.deploymentId);
            await discovery.observe(owner.id);
            expect(await discovery.status(key)).toMatchObject({ state: "unverified" });
            await expect(approve()).rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
            expect(await route()).toMatchObject({ enabled: true, baseUrl: oldOrigin });
            wrongIdentity = false;
            await new Promise(resolve => setTimeout(resolve, 1100));
            await discovery.observe(owner.id);
            expect(await discovery.status(key)).toMatchObject({ state: "pending", origin: newOrigin });
            await approve();
            expect(await route()).toMatchObject({ enabled: true, baseUrl: newOrigin });
            expect(fetch).toHaveBeenCalledWith(newOrigin + "/.well-known/mosaic-manifest", expect.objectContaining({ redirect: "error" }));
        } finally { fetch.mockRestore(); }
    });

    it("confirms the full managed Git SHA and exact origin manifest before a new Admin release", async () => {
        perms.state.codes = ["deploy:prod:*"];
        const yaml = MANIFEST.replace("domains:\n  prod: points.example.com", "origins: { prod: 'http://notes:3100' }")
            .replace("type: git, url: https://git.example.com/team/member-points.git, branch: main", "type: git-deploykey, branch: main");
        const app = await registerApp(yaml);
        const address = "git@git.example.com:team/member-points.git";
        const sha = "b".repeat(40);
        await connection.getRepository(DeployableAppEntity).update(app.appId, { repoRef: address });
        await fillSecret(app.appId);
        const remote = { current: { remote: { sshUrl: address } }, commitSha: sha, manifestYaml: yaml };
        const confirmedReleaseManifest = jest.fn().mockResolvedValueOnce({ ...remote, manifestYaml: yaml.replace("notes:3100", "other:3100") }).mockResolvedValue(remote);
        (orchestration as any).repositoryGrants = {
            resolveReleaseSource: async () => ({ type: "git-deploykey", branch: "main", url: address, managedKeyId: "fixture-key" }),
            confirmedReleaseManifest,
        };
        // Managed normalization fills the source address before hashing.
        const parsed = parseAppManifest(yaml);
        if (!parsed.ok) throw new Error("invalid fixture manifest");
        const normalized = parsed.manifest;
        normalizeManagedManifest(normalized, address, "main");
        const manifestDigest = createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
        await connection.getRepository(DeployableAppEntity).update(app.appId, { manifestJson: JSON.stringify(normalized), manifestDigest });
        const input = { appId: app.appId, targetId, envName: "prod", manifestDigest, deferProjection: true };
        await expect(orchestration.triggerDeploy(actor, input)).rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
        expect(recordedInputs).toHaveLength(0);
        const accepted = await orchestration.triggerDeploy(actor, input);
        expect(accepted.deployment).toMatchObject({ attemptPhase: "queued", expectedCommitSha: sha, privateOriginUrl: "http://notes:3100" });
    });

    it("keeps domains-only retries and retains prior alpha attempt readback", async () => {
        perms.state.codes = ["deploy:prod:*"];
        const app = await registerApp();
        await fillSecret(app.appId);
        const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected probe"));
        try {
            const original = { appId: app.appId, targetId, envName: "prod", manifestDigest: app.manifestDigest, clientCommandId: "alpha" };
            const first = await orchestration.triggerDeploy(actor, original);
            const alpha = "http://old.apps.internal.test";
            await connection.getRepository(DeploymentEntity).update(first.deployment.deploymentId, { privateOriginUrl: alpha, resolvedUrl: alpha });
            expect((await orchestration.triggerDeploy(actor, original)).deployment).toMatchObject({ privateOriginUrl: alpha, resolvedUrl: alpha });
            const next = await orchestration.triggerDeploy(actor, { ...original, clientCommandId: "new-legacy-command" });
            expect(next.deployment).toMatchObject({ privateOriginUrl: null, resolvedUrl: "points.example.com" });
            expect(fetch).not.toHaveBeenCalled();
        } finally { fetch.mockRestore(); }
    });

    it("handles MCP delivery approval with exact references, live permissions, and retained historical routes", async () => {
        perms.state.codes = ["platform:deploy:read", "platform:deploy:approve", "platform:service:write", "deploy:prod:member-points"];
        const app = await registerApp();
        await fillSecret(app.appId);
        const scope = { appId: String(app.appId), envName: "prod", targetId: String(targetId) };
        const approvals = new ApplicationDeliveryApprovalService(connection.getRepository(DeployableAppEntity), perms.service, gate, discovery);
        const first = (await orchestration.triggerDeploy(actor, scope)).deployment;
        const service = (await directory.getRawByKey(catalogKey(app.appId, "prod")))!;
        const sources = connection.getRepository(ApplicationDeclarationEntity);
        const attempts = connection.getRepository(DeploymentEntity);
        const fingerprint = "b".repeat(64);
        async function observe(deploymentId: string, pathPattern: string, age = 0) {
            const row = (await sources.findOne(service.id))!;
            const owner = (await connection.getRepository(ServiceRegistryEntity).findOne(service.id))!;
            await attempts.update(deploymentId, { runtimeInvalidatedAt: new Date(Date.now() - 200_000) });
            await sources.update(service.id, {
                runtimeVerifiedAt: new Date(Date.now() - age), error: null,
                candidate: { declaration: { manifestVersion: 2, appKey: "points", name: "Points",
                    entries: [{ id: "points", type: "page", pathPattern }],
                    requests: [{ code: "auth:introspect", reason: "fixture-private-reason" }, { code: "unrecognized", reason: "test" }] },
                    integrationFingerprint: fingerprint, discoveryFingerprint: fingerprint,
                    sourceRevision: row.revision, serviceRevision: owner.configurationRevision, deploymentAttempt: String(deploymentId),
                } as any,
            });
        }
        const waiting = await approvals.candidate(actor, scope);
        expect(waiting.portal.approval).toBeNull();
        const integration = waiting.integration.approval!;
        expect(integration).toEqual({ ...scope, deploymentId: String(first.deploymentId), expectedManifestDigest: app.manifestDigest });

        perms.state.codes = ["platform:deploy:read", "platform:service:write", "deploy:prod:member-points"];
        await expect(approvals.approveIntegration(actor, integration)).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        perms.state.codes.push("platform:deploy:approve");
        await expect(approvals.approveIntegration(actor, { ...integration, expectedManifestDigest: "0".repeat(64) }))
            .rejects.toThrow("STALE_DEPLOYMENT_APPROVAL");
        const other = await targetService.create(actor, { name: "another-target", driverKey: "fake", baseUrl: "fake://another-target", credentialToken: "tok" });
        await expect(approvals.approveIntegration(actor, { ...integration, targetId: String(other.targetId) }))
            .rejects.toThrow("STALE_DEPLOYMENT_APPROVAL");
        const livePermissionRead = jest.spyOn(perms.service as { findUserPermissionCodes: () => Promise<string[]> }, "findUserPermissionCodes")
            .mockResolvedValueOnce(perms.state.codes).mockResolvedValueOnce(["deploy:prod:member-points"]);
        await expect(approvals.approveIntegration(actor, integration)).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        livePermissionRead.mockRestore();
        expect((await gate.find(app.appId, "prod"))?.state).toBe("pending");
        await expect(approvals.approveIntegration(actor, integration)).resolves.toMatchObject({ state: "approved" });
        await expect(approvals.approveIntegration(actor, integration)).rejects.toThrow("STALE_DEPLOYMENT_APPROVAL");
        expect((await approvals.candidate(actor, scope)).integration).toMatchObject({ state: "approved", approval: null });

        await observe(first.deploymentId, "/points/*");
        const candidate = await approvals.candidate(actor, scope);
        expect(candidate.portal).toMatchObject({ state: "pending", paths: ["/points/*"], grantCodes: ["auth:introspect"] });
        expect(JSON.stringify(candidate)).not.toMatch(/fixture-private-reason|unrecognized|points\.example\.com\//);
        const portal = { ...candidate.portal.approval!, grants: ["auth:introspect"] };
        perms.state.codes = ["platform:deploy:read", "platform:deploy:approve", "deploy:prod:member-points"];
        await expect(approvals.approveApplication(actor, portal)).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        perms.state.codes.push("platform:service:write");
        await expect(approvals.approveApplication(actor, { ...portal, grants: ["points:grant"] }))
            .rejects.toThrow("APPLICATION_GRANT_NOT_REQUESTED");
        await expect(approvals.approveApplication(actor, { ...portal, expectedFingerprint: "a".repeat(64) }))
            .rejects.toThrow("APPLICATION_CANDIDATE_CHANGED");
        await observe(first.deploymentId, "/points/*", 130_000);
        expect((await approvals.candidate(actor, scope)).portal).toMatchObject({ state: "unverified", approval: null });
        await expect(approvals.approveApplication(actor, portal)).rejects.toThrow("DEPLOYMENT_APPROVAL_RUNTIME_UNVERIFIED");
        await observe(first.deploymentId, "/points/*");
        await expect(approvals.approveApplication(actor, portal)).resolves.toMatchObject({ state: "approved" });
        expect((await directory.getRawByKey(service.key))?.grants).toEqual(["auth:introspect"]);
        await expect(approvals.approveApplication(actor, portal)).rejects.toThrow("SERVICE_CONFIGURATION_CONFLICT");

        const second = (await orchestration.triggerDeploy(actor, scope)).deployment;
        await observe(second.deploymentId, "/new-points/*");
        const next = await approvals.candidate(actor, scope);
        expect(next.portal).toMatchObject({
            state: "pending", paths: ["/new-points/*"],
            approved: { deploymentId: String(first.deploymentId), paths: ["/points/*"] },
        });
        await expect(approvals.approveApplication(actor, portal)).rejects.toThrow();
        expect((await approvals.candidate(actor, scope)).portal.approved?.paths).toEqual(["/points/*"]);
        perms.state.codes = ["platform:deploy:read", "platform:service:write", "platform:deploy:approve", "deploy:stage:member-points"];
        await expect(approvals.candidate(actor, scope)).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        await expect(approvals.approveApplication(actor, { ...next.portal.approval!, grants: [] })).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
    });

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

    it("merges Admin and MCP overlays atomically with environment authorization and revision checks", async () => {
        perms.state.codes = ["platform:deploy:read", "deploy:prod:member-points"];
        const app = await registerApp(MANIFEST.replace("  prod: points.example.com", "  prod: points.example.com\n  stage: stage.example.com")
            .replace("  PAGE_SIZE:", '  THEME: { kind: value, default: "light" }\n  PAGE_SIZE:'));
        const initial = await registration.environmentConfiguration(actor, app.appId, "prod");
        expect(initial.values).toContainEqual({ key: "PAGE_SIZE", source: "default", value: "20" });
        expect(initial.values.map(item => item.key)).toEqual(["THEME", "PAGE_SIZE"]);
        const expected = { manifestDigest: initial.manifestDigest, configRevision: initial.configRevision };
        await expect(registration.environmentConfiguration(actor, app.appId, "stage")).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        await expect(registration.setEnvOverrides(actor, app.appId, "prod", { DATABASE_URL: "x" }, expected)).rejects.toThrow("ENV_OVERRIDE_NOT_ALLOWED");
        const raced = await Promise.allSettled([
            registration.setEnvOverrides(actor, app.appId, "prod", { PAGE_SIZE: "50" }, expected),
            registration.setEnvOverrides(actor, app.appId, "prod", { THEME: "dark" }, expected),
        ]);
        expect(raced.filter(item => item.status === "fulfilled")).toHaveLength(1);
        expect(raced.filter(item => item.status === "rejected")).toEqual([expect.objectContaining({ reason: expect.objectContaining({ message: "DEPLOY_CONFIGURATION_CHANGED" }) })]);
        await Promise.all([
            registration.setEnvOverrides(actor, app.appId, "prod", { PAGE_SIZE: "50" }),
            registration.setEnvOverrides(actor, app.appId, "prod", { THEME: "dark" }),
        ]);
        perms.state.codes.push("deploy:stage:member-points");
        expect((await registration.environmentConfiguration(actor, app.appId, "prod")).values).toEqual([
            { key: "THEME", source: "override", value: "dark" }, { key: "PAGE_SIZE", source: "override", value: "50" },
        ]);
        expect((await registration.environmentConfiguration(actor, app.appId, "stage")).values).toContainEqual({ key: "PAGE_SIZE", source: "default", value: "20" });
    });

    it.each(["configuration", "secret"])("rejects a change to the prepared %s before deployment reservation", async change => {
        perms.state.codes = ["deploy:prod:member-points"];
        const app = await registerApp();
        await fillSecret(app.appId);
        secrets.store.set("ai-providers/OPENAI_API_KEY|prod", "fixture-ref");
        const driverTarget = targetService.driverTarget.bind(targetService);
        jest.spyOn(targetService, "driverTarget").mockImplementationOnce(async (...args) => {
            if (change === "configuration") await registration.setEnvOverrides(actor, app.appId, "prod", { PAGE_SIZE: "50" });
            else await orchestration.setSecretEnvValue(actor, app.appId, "prod", "DATABASE_URL", "new-secret");
            return driverTarget(...args);
        });
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toThrow("DEPLOY_CONFIGURATION_CHANGED");
        expect(await connection.getRepository(DeploymentEntity).count()).toBe(0);
        expect(recordedInputs).toHaveLength(0);
    });

    it("drops inapplicable overrides and refuses to send a removed key to an existing Coolify instance", async () => {
        perms.state.codes = ["platform:deploy:read", "deploy:prod:member-points"];
        const app = await registerApp();
        await fillSecret(app.appId);
        await registration.setEnvOverrides(actor, app.appId, "prod", { PAGE_SIZE: "50" });
        secrets.store.set("ai-providers/OPENAI_API_KEY|prod", "fixture-ref");
        await connection.getRepository(DeployTargetEntity).update(targetId, { driverKey: "coolify-api" });
        const deployments = connection.getRepository(DeploymentEntity);
        await deployments.save({
            appId: app.appId, targetId, envName: "prod", supplierAppId: "previous",
            managedEnvKeysJson: JSON.stringify(["PAGE_SIZE"]),
            manifestSnapshotJson: (await registration.get(app.appId)).manifestJson, attemptPhase: "healthy",
        });
        await registration.syncManifest(actor, app.appId, MANIFEST.replace(/^  PAGE_SIZE:.*\n/m, ""));
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId })).rejects.toThrow("DEPLOY_ENV_REMOVAL_UNSUPPORTED");
        await registration.syncManifest(actor, app.appId, MANIFEST);
        expect((await registration.environmentConfiguration(actor, app.appId, "prod")).values)
            .toContainEqual({ key: "PAGE_SIZE", source: "default", value: "20" });
        expect(await deployments.count()).toBe(1);
        expect(recordedInputs).toHaveLength(0);
    });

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
        return { app, deployment, key: catalogKey(app.appId, "prod") };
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

    it("requires the managed environment to finish deploying before removing its declaration", async () => {
        const { app, deployment, key } = await deployForRemoval();
        const state = await discovery.status(key);
        const stopped = await discovery.setEnabled(key, { expectedServiceId: state.serviceId, expectedRevision: state.serviceRevision }, false);
        const baseline = { expectedServiceId: stopped.serviceId, expectedRevision: stopped.serviceRevision, expectedSourceRevision: stopped.sourceRevision };
        const deployments = connection.getRepository(DeploymentEntity);
        await deployments.update(deployment.deploymentId, { activeKey: `${app.appId}:prod` });
        await expect(discovery.remove(key, baseline, "admin")).rejects.toThrow("APPLICATION_DEPLOYMENT_IN_PROGRESS");
        await deployments.update(deployment.deploymentId, { activeKey: null });
        await discovery.remove(key, baseline, "admin");
        expect(await directory.getRawByKey(key)).toBeFalsy();
        await expect(registration.remove(actor, app.appId)).resolves.toEqual({ removed: true, removedDirectoryCount: 0 });
        expect((await orchestration.history(app.appId)).map(row => row.deploymentId)).toEqual([deployment.deploymentId]);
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
        const service = await directory.getRawByKey(catalogKey(app.appId, "prod"));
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
        perms.state.codes = ["deploy:prod:*"];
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
        expect(await directory.getRawByKey(catalogKey(app.appId, "prod"))).toMatchObject({ enabled: true, grants: [] });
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
        await expect(orchestration.triggerDeploy(actor, { ...input, expectedCommitSha: "a".repeat(40) })).rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
        await expect(orchestration.triggerDeploy(actor, { ...input, confirmVolumesRemoved: true }))
            .rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
    });

    it("rejects a SHA appended to a historical command discovered only after a reservation conflict", async () => {
        perms.state.codes = ["deploy:prod:member-points"];
        const yaml = MANIFEST.replace("type: git, url: https://git.example.com/team/member-points.git, branch: main", "type: git-deploykey, branch: main");
        const app = await registerApp(yaml);
        const appId = String(app.appId);
        const address = "git@git.example.com:team/member-points.git";
        await connection.getRepository(DeployableAppEntity).update(appId, { repoRef: address });
        await fillSecret(appId);
        secrets.store.set("ai-providers/OPENAI_API_KEY|prod", "fixture-ref");
        const expectedCommitSha = "a".repeat(40);
        const confirm = jest.fn(async () => ({ current: { remote: { sshUrl: address } }, manifestYaml: yaml, commitSha: expectedCommitSha }));
        (orchestration as any).repositoryGrants = {
            resolveReleaseSource: async () => ({ type: "git-deploykey", branch: "main", url: address, managedKeyId: "fixture-key" }),
            confirmedReleaseManifest: confirm,
        };
        const originalParams = { appId, envName: "prod", targetId, manifestDigest: app.manifestDigest, confirmVolumesRemoved: true };
        const command = { ...originalParams, clientCommandId: "123e4567-e89b-42d3-a456-426614174001", deferProjection: true };
        const attempts = connection.getRepository(DeploymentEntity);
        const original = await attempts.save({ ...command, startedBy: actor.id, attemptPhase: "unknown",
            commandFingerprint: createHash("sha256").update(JSON.stringify(originalParams)).digest("hex") });
        const selectCommand = jest.spyOn(attempts, "findOne").mockResolvedValueOnce(undefined);
        await expect(orchestration.triggerDeploy(actor, { ...command, expectedCommitSha })).rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
        expect(confirm).toHaveBeenCalledTimes(1);
        expect(selectCommand.mock.calls.filter(([query]) =>
            typeof query === "object" && "where" in query && "clientCommandId" in (query.where as object))).toHaveLength(2);
        await expect(orchestration.triggerDeploy(actor, command)).resolves.toMatchObject({ deployment: { deploymentId: original.deploymentId } });
        expect(recordedInputs).toHaveLength(0);
        expect(await attempts.count()).toBe(1);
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
        perms.state.codes = ["deploy:prod:*"];
        await orchestration.setSecretEnvValue(actor, other.appId, "prod", "DATABASE_URL", "x");
        (orchestration as any).repositoryGrants = { resolveReleaseSource: jest.fn(async () => { throw new Error("MANAGED_REPOSITORY_GRANT_REQUIRED"); }) };
        await expect(orchestration.triggerDeploy(actor, { appId: other.appId, envName: "prod", targetId,
            manifestDigest: other.manifestDigest, clientCommandId: "123e4567-e89b-42d3-a456-426614174003", deferProjection: true }))
            .rejects.toThrow("MANAGED_REPOSITORY_GRANT_REQUIRED");
        expect(deploy).not.toHaveBeenCalled();
        expect(await connection.getRepository(DeploymentEntity).count({ appId: other.appId })).toBe(0);
    });

    it.each([
        ["matched", "a".repeat(40), "healthy", null],
        ["matched", "b".repeat(40), "failed", "DEPLOYMENT_SOURCE_REVISION_MISMATCH"],
        ["matched", "abc1234", "unknown", "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED"],
        ["matched", undefined, "unknown", "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED"],
        ["mismatched", "a".repeat(40), "unknown", "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED"],
        ["unconfirmed", "a".repeat(40), "unknown", "DEPLOYMENT_SOURCE_REVISION_UNCONFIRMED"],
    ] as const)("checks a managed receipt with app identity %s and SHA %s", async (applicationMatch, sourceRevision, phase, code) => {
        perms.state.codes = ["deploy:prod:member-points"];
        const app = await registerApp(MANIFEST.replace("type: git, url: https://git.example.com/team/member-points.git, branch: main", "type: git-deploykey, branch: main"));
        const address = "git@git.example.com:team/member-points.git";
        await connection.getRepository(DeployableAppEntity).update(app.appId, { repoRef: address });
        await fillSecret(app.appId);
        secrets.store.set("ai-providers/OPENAI_API_KEY|prod", "fixture-ref");
        const remoteManifest = MANIFEST.replace("type: git, url: https://git.example.com/team/member-points.git, branch: main", "type: git-deploykey, branch: main");
        const grants = {
            resolveReleaseSource: jest.fn(async () => ({ type: "git-deploykey", branch: "main",
                url: address, managedKeyId: "fixture-key" })),
            confirmedReleaseManifest: jest.fn(async () => ({ current: { remote: { sshUrl: address } },
                manifestYaml: remoteManifest, commitSha: "a".repeat(40) })),
            confirmSuccessfulBuild: jest.fn(),
        };
        (orchestration as any).repositoryGrants = grants;
        const driver = registry.get("fake")!;
        jest.spyOn(driver, "readDeployment").mockResolvedValue({ state: "succeeded", applicationMatch, sourceRevision });
        const command = { appId: app.appId, envName: "prod", targetId, manifestDigest: app.manifestDigest,
            clientCommandId: "123e4567-e89b-42d3-a456-426614174001", expectedCommitSha: "a".repeat(40), deferProjection: true };
        await expect(orchestration.triggerDeploy(actor, { ...command, expectedCommitSha: undefined })).rejects.toThrow("DEPLOYMENT_EXPECTED_COMMIT_REQUIRED");
        grants.confirmedReleaseManifest.mockRejectedValueOnce(new Error("REPO_PREVIEW_STALE"));
        await expect(orchestration.triggerDeploy(actor, command)).rejects.toThrow("REPO_PREVIEW_STALE");
        expect(recordedInputs).toHaveLength(0);
        const first = await orchestration.triggerDeploy(actor, command);
        const result = await orchestration.refreshProjection(actor, String(first.deployment.deploymentId));
        expect(result.deployment).toMatchObject({ attemptPhase: phase, expectedCommitSha: command.expectedCommitSha, sourceFailureCode: code });
        expect((await gate.find(app.appId, "prod"))?.deployedDigest).toBe(phase === "healthy" ? app.manifestDigest : null);
        expect(grants.confirmSuccessfulBuild).toHaveBeenCalledTimes(phase === "healthy" ? 1 : 0);
        await expect(orchestration.triggerDeploy(actor, { ...command, expectedCommitSha: undefined })).rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
        await expect(orchestration.triggerDeploy(actor, { ...command, expectedCommitSha: "e".repeat(40) })).rejects.toThrow("DEPLOYMENT_COMMAND_REUSED");
        grants.confirmedReleaseManifest.mockRejectedValue(new Error("REPO_PREVIEW_STALE"));
        expect((await orchestration.triggerDeploy(actor, command)).deployment.deploymentId).toBe(first.deployment.deploymentId);
        expect(recordedInputs).toHaveLength(1);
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
        perms.state.codes = ["deploy:prod:member-points"];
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
        const status = await orchestration.applicationStatusForMcp(actor, { appId: app.appId });
        expect(status.environments).toHaveLength(2);
        expect(status.environments.every(group => group.targetId)).toBe(true);
        const primary = status.environments.find(group => group.targetId === String(targetId))!;
        expect(primary.latestAttempt.deploymentId).toBe(failed.deploymentId);
        expect(primary.latestHealthy.deploymentId).toBe(healthy.deploymentId);
        expect(primary.integration).toMatchObject({ state: "pending" });
        expect(status.environments.find(group => group.targetId === String(secondTarget.targetId))!.latestAttempt.deploymentId).toBe(queued.deploymentId);
        await expect(orchestration.applicationStatusForMcp(actor, { appId: app.appId, envName: "staging" })).rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        expect((await orchestration.historyForMcp({ appId: app.appId, limit: 2 })).map(row => row.deploymentId)).toEqual([queued.deploymentId, failed.deploymentId]);
        expect((await orchestration.getForMcp(actor, { commandId: healthy.clientCommandId! })).deploymentId).toBe(healthy.deploymentId);
        await expect(orchestration.getForMcp(actor, { commandId: queued.clientCommandId! })).rejects.toThrow("DEPLOYMENT_NOT_FOUND");
    });

    it("keeps environment-owned routes, approval provenance and current runtime independent", async () => {
        perms.state.codes = ["deploy:prod:member-points"];
        const app = await registerApp(MANIFEST.replace("  prod: points.example.com", "  prod: points.example.com\n  stage: stage.example.com"));
        await fillSecret(app.appId);
        const first = (await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId })).deployment;
        const integration = (await gate.find(app.appId, "prod"))!;
        const directory = connection.getRepository(ServiceRegistryEntity);
        const sources = connection.getRepository(ApplicationDeclarationEntity);
        const deployments = connection.getRepository(DeploymentEntity);
        const owner = await directory.findOneOrFail(integration.directoryServiceId!);
        const firstId = String(first.deploymentId);
        const now = Date.now();
        const sha = "a".repeat(40);
        const fingerprint = "b".repeat(64);
        const runtimeProof = "c".repeat(64);
        const declaration = { entries: [{ type: "page", pathPattern: "/points" }] };
        const route = await directory.save({ key: "decl-fixture-points", name: "Points", baseUrl: owner.baseUrl,
            entryType: "zone", enabled: true, pathPattern: "/points", declarationOwnerId: owner.id });
        expect(route.declarationOwnerId).toBe(owner.id);
        await deployments.update(first.deploymentId, { expectedCommitSha: sha, sourceRevision: sha, runtimeIdentityDigest: runtimeProof, runtimeInvalidatedAt: new Date(now - 120_000) });
        const newest = await deployments.save({ appId: app.appId, envName: "prod", targetId, attemptPhase: "failed",
            state: "failed", runtimeInvalidatedAt: new Date(now - 40_000) });
        const second = await targetService.create(actor, { name: "two", driverKey: "fake", baseUrl: "fake://two", credentialToken: "tok" });
        await deployments.save({ appId: app.appId, envName: "prod", targetId: second.targetId, attemptPhase: "failed" });
        await deployments.save({ appId: app.appId, envName: "stage", targetId, attemptPhase: "healthy" });
        const observe = (at: Date, deploymentId = firstId) => sources.update(owner.id, {
            candidate: { declaration, integrationFingerprint: fingerprint, deploymentAttempt: deploymentId,
                sourceRevision: 1, serviceRevision: owner.configurationRevision } as any,
            deploymentAttempt: deploymentId, runtimeProof, activeDeploymentAttempt: firstId, activeFingerprint: fingerprint,
            runtimeVerifiedAt: at, checkedAt: at, error: null,
        });
        const status = () => orchestration.applicationStatusForMcp(actor, { appId: app.appId });
        const primary = async () => (await status()).environments.find(group => String(group.targetId) === String(targetId))!;
        await observe(new Date(now - 50_000));
        expect((await primary()).currentRunning.state).toBe("stale");
        expect((await primary()).portalRoutes).toMatchObject({ state: "waiting", approved: { paths: ["/points"] } });
        await observe(new Date(now - 10_000));
        const result = await primary();
        expect(result.latestAttempt.deploymentId).toBe(newest.deploymentId);
        expect(result.latestHealthy?.deploymentId).toBe(first.deploymentId);
        expect(result.currentRunning).toMatchObject({ state: "verified", deploymentId: firstId, sourceRevision: sha });
        expect(result.portalRoutes).toMatchObject({ scope: "environment", state: "active", runningDeploymentId: firstId,
            candidate: { deploymentId: firstId, paths: ["/points"] }, approved: { deploymentId: firstId, paths: ["/points"] } });
        const scoped = await orchestration.applicationStatusForMcp(actor, { appId: app.appId, targetId: String(second.targetId) });
        expect(scoped.environments[0]).toMatchObject({ currentRunning: { state: "unknown" }, portalRoutes: { runningDeploymentId: null,
            approved: { targetId: String(targetId) } } });
        expect((await status()).allowedEnvironments).toEqual(["prod"]);
        expect((await status()).environments.map(group => group.envName)).toEqual(["prod", "prod"]);

        await deployments.update(newest.deploymentId, { attemptPhase: "healthy", state: "healthy", expectedCommitSha: sha, sourceRevision: sha, runtimeIdentityDigest: runtimeProof });
        await connection.getRepository(DeployIntegrationEntity).update(integration.integrationId, { deployedAttemptId: newest.deploymentId });
        await observe(new Date(now - 5_000), String(newest.deploymentId));
        expect((await primary()).portalRoutes).toMatchObject({ runningDeploymentId: String(newest.deploymentId),
            approved: { deploymentId: firstId }, candidate: { deploymentId: String(newest.deploymentId) } });
        await sources.update(owner.id, { error: "APPLICATION_DISCOVERY_UNAVAILABLE", runtimeVerifiedAt: null });
        expect((await primary()).portalRoutes).toMatchObject({ state: "failed", approved: { paths: ["/points"] } });
        await observe(new Date(now - 130_000), String(newest.deploymentId));
        expect((await primary()).currentRunning.state).toBe("stale");
        await observe(new Date(now - 5_000), String(newest.deploymentId));
        await targetService.disable(actor, targetId);
        expect((await primary()).currentRunning.state).toBe("stale");
        expect((await primary()).portalRoutes).toMatchObject({ state: "waiting", approved: { paths: ["/points"] } });
        await directory.update(owner.id, { enabled: false });
        expect((await primary()).portalRoutes).toMatchObject({ state: "stopped", approved: { paths: ["/points"] } });
    });

    it("migrates a proven legacy directory and keeps a colliding historical name unclaimed", async () => {
        perms.state.codes = ["deploy:*"];
        const app = await registerApp();
        const colliding = await registerApp(MANIFEST.replace("name: member-points", "name: member")
            .replace("prod: points.example.com", "points-prod: other.example.test"));
        const left = await gate.getOrCreate(app.appId, "prod");
        const right = await gate.getOrCreate(colliding.appId, "points-prod");
        const deployment = await connection.getRepository(DeploymentEntity).save({
            appId: app.appId, envName: "prod", targetId, attemptPhase: "healthy",
            manifestDigest: app.manifestDigest, resolvedUrl: "https://points.example.com",
        });
        const legacy = await directory.upsert("deploy-member-points-prod", {
            name: "Legacy application", baseUrl: "https://points.example.com", enabled: true, entryType: "none",
        }, "fixture", { expectedRevision: 0 });
        await connection.getRepository(ServiceRegistryEntity).update(legacy.id, { manifestVersion: 2 });
        await connection.getRepository(ApplicationDeclarationEntity).save({
            serviceId: legacy.id, origin: "https://points.example.com", deploymentAttempt: String(deployment.deploymentId),
            activeFingerprint: "b".repeat(64),
        });
        const integrations = connection.getRepository(DeployIntegrationEntity);
        await integrations.update(left.integrationId, { deployedAttemptId: deployment.deploymentId, deployedDigest: app.manifestDigest });
        await integrations.update(right.integrationId, { deployedAttemptId: deployment.deploymentId, deployedDigest: app.manifestDigest });
        const runner = connection.createQueryRunner();
        await new ApplicationDeliveryDirectory1797900000000().up(runner);
        await runner.release();
        expect((await gate.find(app.appId, "prod"))?.directoryServiceId).toBe(legacy.id);
        expect((await gate.find(colliding.appId, "points-prod"))?.directoryServiceId).toBeNull();
        expect((await connection.getRepository(ApplicationDeclarationEntity).findOne(legacy.id))?.activeDeploymentAttempt).toBeNull();
        expect(await directory.getRawByKey("deploy-member-points-prod")).toMatchObject({ id: legacy.id });
    });

    it("does not reuse a directory key claimed by another app or by manual registration", async () => {
        perms.state.codes = ["deploy:*"];
        const app = await registerApp();
        await fillSecret(app.appId);
        const key = catalogKey(app.appId, "prod");
        expect(key).not.toBe(catalogKey("999", "prod"));
        await directory.upsert(key, { name: "Independent", baseUrl: "https://independent.example.test",
            entryType: "none", enabled: true }, "fixture", { expectedRevision: 0 });
        const first = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(first.deployment.attemptPhase).toBe("verifying");
        expect((await gate.find(app.appId, "prod"))?.directoryServiceId).toBeNull();
        expect(await directory.getRawByKey(key)).toMatchObject({ name: "Independent" });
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
