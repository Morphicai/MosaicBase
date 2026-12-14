import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { ApplicationRuntimeControlService } from "../application-runtime-control.service";
import { DeploymentOrchestrationService } from "../../orchestration/deployment-orchestration.service";
import { DeploymentProjectionService } from "../../projection/projection.service";
import { DeployTargetService } from "../../targets/deploy-target.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { FakeDeployDriver } from "../../contract/fake-driver";
import { DeployInput } from "../../contract/supplier-contract";

const actor = { id: "operator-1" };
const input: DeployInput = {
    appName: "runtime-app", envName: "prod", source: { type: "image", image: "nginx:alpine" },
    build: { pack: "dockerfile" }, envs: {}, domains: ["runtime.example.com"], volumes: [],
};

describe("ApplicationRuntimeControlService", () => {
    let db: Connection;
    let service: ApplicationRuntimeControlService;
    let orchestration: DeploymentOrchestrationService;
    let driver: FakeDeployDriver;
    let app: DeployableAppEntity;
    let target: any;
    let deployment: DeploymentEntity;
    let gate: any;
    let perms: any;

    beforeEach(async () => {
        db = await createConnection({ name: `runtime-${Date.now()}-${Math.random()}`, type: "better-sqlite3", database: ":memory:",
            entities: [DeployTargetEntity, DeployableAppEntity, DeploymentEntity], synchronize: true });
        const apps = db.getRepository(DeployableAppEntity);
        const targets = db.getRepository(DeployTargetEntity);
        const deployments = db.getRepository(DeploymentEntity);
        driver = new FakeDeployDriver();
        const registry = new DeployDriverRegistry(driver);
        const secrets = { resolve: jest.fn(async () => "token"), writeInternal: jest.fn(async () => ({})) } as any;
        const logs = { createLog: jest.fn(async () => null) } as any;
        perms = { findUserPermissionCodes: jest.fn(async () => ["deploy:prod:runtime-app"]) };
        const targetService = new DeployTargetService(targets, deployments, registry, secrets, logs);
        gate = { find: jest.fn(), view: jest.fn(), getOrCreate: jest.fn(), listForApp: jest.fn(), afterDeploy: jest.fn() };
        const projection = new DeploymentProjectionService(deployments, { pollTimeoutMs: 1000 });
        orchestration = new DeploymentOrchestrationService(apps, targets, deployments, registry, secrets, gate, projection,
            targetService, perms, logs);
        service = new ApplicationRuntimeControlService(apps, targets, deployments, registry, targetService, perms, orchestration);
        app = await apps.save(apps.create({ name: "runtime-app", codeSourceId: "source-1", repoRef: "nginx:alpine",
            manifestJson: JSON.stringify({ name: "runtime-app", domains: { prod: ["runtime.example.com"] }, services: [], env: {} }),
            manifestDigest: "a".repeat(64), createdBy: actor.id }));
        target = await targetService.create(actor, { name: "runtime", driverKey: "fake", baseUrl: "fake://local", credentialToken: "token" });
        const handle = await driver.ensureApp({ baseUrl: "fake://local", token: "token" }, input);
        await driver.deploy({ baseUrl: "fake://local", token: "token" }, handle, input);
        deployment = await deployments.save(deployments.create({ appId: app.appId, targetId: target.targetId, envName: "prod",
            supplierAppId: handle.supplierAppId, supplierDeploymentRef: "deployment-1", resolvedUrl: handle.url,
            attemptPhase: "healthy", state: "healthy", manifestDigest: app.manifestDigest, startedBy: actor.id }));
    });
    afterEach(async () => { await db?.close(); });

    it("starts, stops and restarts the exact instance without a release or integration write", async () => {
        const deploy = jest.spyOn(driver, "deploy");
        const stopped = await service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop");
        expect(stopped).toMatchObject({ accepted: true, action: "stop", fresh: true,
            deployment: { deploymentId: deployment.deploymentId, attemptPhase: "healthy", state: "stopped" } });
        await service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "start");
        const restarted = await service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "restart");
        expect(restarted.deployment.state).toBe("healthy");
        expect((await db.getRepository(DeploymentEntity).findOneOrFail(deployment.deploymentId)).runtimeInvalidatedAt).toBeInstanceOf(Date);
        expect(deploy).not.toHaveBeenCalled();
        expect(await db.getRepository(DeploymentEntity).count()).toBe(1);
        expect(gate.getOrCreate).not.toHaveBeenCalled();
        expect(gate.afterDeploy).not.toHaveBeenCalled();
    });

    it("rechecks current permission before reaching the driver", async () => {
        perms.findUserPermissionCodes.mockResolvedValue([]);
        const stop = jest.spyOn(driver, "stop");
        await expect(service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop"))
            .rejects.toMatchObject({ response: { code: "DEPLOYMENT_ACCESS_DENIED" } });
        expect(stop).not.toHaveBeenCalled();
    });

    it("rejects missing instances, active releases and disabled or unreachable targets", async () => {
        const stop = jest.spyOn(driver, "stop");
        await expect(service.execute(actor, { appId: app.appId, envName: "staging", targetId: target.targetId }, "stop"))
            .rejects.toThrow("DEPLOYMENT_ACCESS_DENIED");
        perms.findUserPermissionCodes.mockResolvedValue(["deploy:staging:runtime-app", "deploy:prod:runtime-app"]);
        await expect(service.execute(actor, { appId: app.appId, envName: "staging", targetId: target.targetId }, "stop"))
            .rejects.toThrow("RUNTIME_INSTANCE_NOT_FOUND");
        await db.getRepository(DeploymentEntity).update(deployment.deploymentId, { activeKey: `${app.appId}:prod` });
        await expect(service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop"))
            .rejects.toThrow("DEPLOYMENT_IN_PROGRESS");
        await db.getRepository(DeploymentEntity).update(deployment.deploymentId, { activeKey: null });
        await db.getRepository(DeployTargetEntity).update(target.targetId, { state: "disabled" });
        await expect(service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop"))
            .rejects.toThrow("TARGET_DISABLED");
        await db.getRepository(DeployTargetEntity).update(target.targetId, { state: "active", lastProbeOk: false });
        await expect(service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop"))
            .rejects.toThrow("TARGET_UNREACHABLE");
        expect(stop).not.toHaveBeenCalled();
    });

    it("does not replay an unconfirmed action", async () => {
        const restart = jest.spyOn(driver, "restart").mockRejectedValue(new Error("response lost"));
        await expect(service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "restart"))
            .rejects.toMatchObject({ response: { code: "RUNTIME_ACTION_UNCONFIRMED", details: { deploymentId: String(deployment.deploymentId) } } });
        expect(restart).toHaveBeenCalledTimes(1);
        expect(await db.getRepository(DeploymentEntity).count()).toBe(1);
    });

    it("returns accepted with a stale projection when the bounded refresh cannot read the supplier", async () => {
        jest.spyOn(driver, "readStatus").mockRejectedValue(new Error("unreachable"));
        const result = await service.execute(actor, { appId: app.appId, envName: "prod", targetId: target.targetId }, "stop");
        expect(result).toMatchObject({ accepted: true, action: "stop", fresh: false });
        expect(result.deployment.isStale).toBe(true);
        expect(result.deployment.attemptPhase).toBe("healthy");
        expect(await db.getRepository(DeploymentEntity).count()).toBe(1);
    });
});
