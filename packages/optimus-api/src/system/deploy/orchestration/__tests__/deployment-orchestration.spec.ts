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
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployIntegrationEntity } from "../../entities/deploy-integration.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { FakeDeployDriver } from "../../contract/fake-driver";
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
grants:
  - code: auth:introspect
    reason: "识别登录顾客身份"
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

function fakeCatalog() {
    const rows = new Map<string, { key: string; id: number; revision: number; entry: Record<string, unknown> }>();
    const upserts: Record<string, unknown>[] = [];
    return {
        rows, upserts,
        service: {
            getRawByKey: async (key: string) => {
                const row = rows.get(key);
                return row ? { key: row.key, id: row.id, configurationRevision: row.revision, baseUrl: row.entry.baseUrl } : null;
            },
            upsert: async (key: string, entry: Record<string, unknown>) => {
                upserts.push(entry);
                const existing = rows.get(key);
                rows.set(key, { key, id: existing?.id ?? rows.size + 1, revision: (existing?.revision ?? 0) + 1, entry });
                return { key, id: rows.get(key)!.id, configurationRevision: rows.get(key)!.revision };
            },
        } as never,
    };
}

const logService = { createLog: async () => null } as never;
const actor = { id: "1" };

describe("DeploymentOrchestrationService(Gate-2 语义)", () => {
    let connection: Connection;
    let secrets: ReturnType<typeof fakeSecrets>;
    let perms: ReturnType<typeof fakePerms>;
    let catalog: ReturnType<typeof fakeCatalog>;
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
            entities: [DeployTargetEntity, DeployableAppEntity, DeploymentEntity, DeployIntegrationEntity],
            synchronize: true,
        });
        secrets = fakeSecrets();
        perms = fakePerms();
        catalog = fakeCatalog();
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
        gate = new DeployIntegrationService(integrationRepo, catalog.service, logService);
        registration = new AppRegistrationService(appRepo as never, logService);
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
        }) as Promise<{ appId: string; name: string }>;
    }

    async function fillSecret(appId: string) {
        await orchestration.setSecretEnvValue(actor, appId, "prod", "DATABASE_URL", "sqlite:////app/data/app.db");
    }

    async function approveCandidate(app: DeployableAppEntity) {
        const row = await gate.find(app.appId, "prod");
        return gate.approve(actor, app, "prod", String(row!.deployedAttemptId));
    }

    it("最小闭环:触发→healthy→待审批→批准→目录接线;fail-closed 但域名可访问", async () => {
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
        // 集成闸 fail-closed:待审批,平台能力为空
        expect(first.integration.state).toBe("pending");
        expect(first.effectiveGrants).toEqual([]);
        const gateRow = catalog.rows.get("deploy-member-points-prod");
        expect(gateRow?.entry.enabled).toBe(false);
        expect(gateRow?.entry.grants).toEqual([]);
        // 目录回写边界归一为 URL 形态(目录 baseUrl 须为合法 http(s) URL)
        expect(gateRow?.entry.baseUrl).toBe("http://points.example.com");

        // 批准 → 目录接线完成
        const appRow = await connection.getRepository(DeployableAppEntity).findOne({ where: { appId: app.appId } });
        const approved = await approveCandidate(appRow!);
        expect(approved.state).toBe("approved");
        expect(approved.effectiveGrants).toEqual(["auth:introspect"]);
        const wired = catalog.rows.get("deploy-member-points-prod");
        expect(wired?.entry.enabled).toBe(true);
        expect(wired?.entry.grants).toEqual(["auth:introspect"]);
        // 无 scope 时省略该键(ServiceEntry 契约为 string|undefined,null 会让 registry validate 崩溃)
        expect(wired?.entry.scope ?? null).toBeNull();
        expect(wired?.entry.trustLevel).toBe("third-party");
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

    it("挂起态:grant 增加 → 待审批且新增不生效、已批保持;批准后生效", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        const appRow = () => connection.getRepository(DeployableAppEntity).findOne({ where: { appId: app.appId } });
        await approveCandidate((await appRow())!);

        const withNewGrant = MANIFEST.replace(
            '  - code: auth:introspect\n    reason: "识别登录顾客身份"',
            '  - code: auth:introspect\n    reason: "识别登录顾客身份"\n  - code: oss:upload\n    reason: "上传门店照片"',
        );
        await registration.syncManifest(actor, app.appId, withNewGrant);
        const result = await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        expect(result.integration.state).toBe("pending");
        expect(result.integration.pendingReason.grantsAdded).toEqual(["oss:upload"]);
        expect(catalog.rows.get("deploy-member-points-prod")?.entry.enabled).toBe(true);
        // 挂起态:已批保持、新增不生效
        expect(result.effectiveGrants).toEqual(["auth:introspect"]);
        expect(catalog.rows.get("deploy-member-points-prod")?.entry.grants).toEqual(["auth:introspect"]);

        const approved = await approveCandidate((await appRow())!);
        expect(approved.effectiveGrants.sort()).toEqual(["auth:introspect", "oss:upload"]);
    });

    it("挂起态:grant 减少 → 部署前显式确认,确认后拆线", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:*"];
        await fillSecret(app.appId);
        const twoGrants = MANIFEST.replace(
            '  - code: auth:introspect\n    reason: "识别登录顾客身份"',
            '  - code: auth:introspect\n    reason: "识别登录顾客身份"\n  - code: oss:upload\n    reason: "上传门店照片"',
        );
        await registration.syncManifest(actor, app.appId, twoGrants);
        await orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId });
        const appRow = await connection.getRepository(DeployableAppEntity).findOne({ where: { appId: app.appId } });
        await approveCandidate(appRow!);

        await registration.syncManifest(actor, app.appId, MANIFEST);
        // 未确认 → 拦截(载荷带稳定失败码 + 待确认清单,供确认框展示)
        await expect(orchestration.triggerDeploy(actor, { appId: app.appId, envName: "prod", targetId }))
            .rejects.toMatchObject({
                response: { message: "CONFIRM_GRANTS_REDUCTION", code: "CONFIRM_GRANTS_REDUCTION", grants: ["oss:upload"] },
            });
        // 确认 → 随部署拆线
        const result = await orchestration.triggerDeploy(actor, {
            appId: app.appId, envName: "prod", targetId, confirmGrantsReduced: true,
        });
        expect(result.effectiveGrants).toEqual(["auth:introspect"]);
        expect(catalog.rows.get("deploy-member-points-prod")?.entry.grants).toEqual(["auth:introspect"]);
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
        expect(catalog.rows.get("deploy-member-points-prod")?.entry).toMatchObject({ enabled: true, grants: ["auth:introspect"] });
    });

    it("approves the healthy snapshot and rejects decisions once a newer candidate replaces it", async () => {
        const app = await registerApp();
        perms.state.codes = ["deploy:prod:member-points"];
        await fillSecret(app.appId);
        const input = { appId: app.appId, envName: "prod", targetId };
        const first = await orchestration.triggerDeploy(actor, input);
        const changed = MANIFEST.replace("识别登录顾客身份", "更新后的授权用途")
            .concat('  - code: oss:upload\n    reason: "上传用户图片"\n');
        await registration.syncManifest(actor, app.appId, changed);
        const newRegistration = await registration.get(app.appId);
        const approved = await gate.approve(actor, newRegistration, "prod", String(first.deployment.deploymentId));
        expect(approved.effectiveGrants).toEqual(["auth:introspect"]);
        expect(approved.requestedGrants[0].reason).toBe("识别登录顾客身份");
        const second = await orchestration.triggerDeploy(actor, input);
        expect(second.integration.pendingReason).toMatchObject({ grantReasonsChanged: ["auth:introspect"], grantsAdded: ["oss:upload"] });
        await expect(gate.approve(actor, newRegistration, "prod", String(first.deployment.deploymentId)))
            .rejects.toMatchObject({ response: { message: "STALE_DEPLOYMENT_APPROVAL" } });
        expect((await approveCandidate(newRegistration)).effectiveGrants).toEqual(["auth:introspect", "oss:upload"]);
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
