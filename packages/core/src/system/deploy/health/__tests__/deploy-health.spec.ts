import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { DeployHealthService } from "../deploy-health.service";
import { DeployHealthEvent, DeployHealthEvents } from "../deploy-health.events";
import { DeployTargetService } from "../../targets/deploy-target.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { DeploymentOrchestrationService } from "../../orchestration/deployment-orchestration.service";
import { DeploymentProjectionService } from "../../projection/projection.service";

/**
 * 失联保留最后已知状态，恢复时重新读取应用状态。这些变化不依赖事件订阅方。
 */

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

const logService = { createLog: async () => null } as never;
const actor = { id: "1" };

describe("DeployHealthService", () => {
    let connection: Connection;
    let health: DeployHealthService;
    let targetService: DeployTargetService;
    let observed: DeployHealthEvent[];
    let targetId: string;
    let orchestration: DeploymentOrchestrationService;
    let readStatus: jest.SpyInstance;

    beforeEach(async () => {
        connection = await createConnection({
            name: `deploy-health-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [DeployTargetEntity, DeployableAppEntity, DeploymentEntity],
            synchronize: true,
        });
        const secrets = fakeSecrets();
        const registry = new DeployDriverRegistry();
        observed = [];
        const targetRepo = connection.getRepository(DeployTargetEntity);
        const deploymentRepo = connection.getRepository(DeploymentEntity);
        const appRepo = connection.getRepository(DeployableAppEntity);
        targetService = new DeployTargetService(targetRepo as never, deploymentRepo as never, registry, secrets.service, logService);
        const events = new DeployHealthEvents({ publish: async (event) => { observed.push(event); } });
        orchestration = new DeploymentOrchestrationService(
            appRepo, targetRepo, deploymentRepo, registry, secrets.service, {} as never,
            new DeploymentProjectionService(deploymentRepo, { pollTimeoutMs: 25 }), targetService, {} as never, logService, events,
        );
        readStatus = jest.spyOn(registry.get("fake")!, "readStatus").mockResolvedValue({ state: "healthy", checkedAt: new Date() });
        health = new DeployHealthService(
            targetRepo, deploymentRepo, appRepo, targetService, events, logService, orchestration,
        );

        const target = await targetService.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok",
        }) as { targetId: string };
        targetId = target.targetId;

        // 一条带「最后已知状态」的投影。
        await connection.getRepository(DeployableAppEntity).save(connection.getRepository(DeployableAppEntity).create({
            name: "member-points", codeSourceId: "1", repoRef: "r", manifestJson: "{}", manifestDigest: "d",
        }));
        await deploymentRepo.save(deploymentRepo.create({
            appId: "1", targetId, envName: "prod",
            supplierAppId: "supplier-app", attemptPhase: "healthy", state: "healthy",
            checkedAt: new Date("2026-11-05T10:00:00Z"), isStale: false,
        }));
    });

    afterEach(async () => { await connection?.close(); });

    it("失联只发布一次事件，投影保留最后已知状态与时间", async () => {
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });

        const [, first] = await Promise.all([health.backgroundProbe(), health.probeTarget(targetId)]);
        expect(first.ok).toBe(false);
        expect(observed).toEqual([expect.objectContaining({ type: "target.unreachable", targetId: String(targetId) })]);

        const deployment = await connection.getRepository(DeploymentEntity).findOne({ where: { deploymentId: "1" } });
        // stale + 最后已知状态原样保留(不是 healthy 改写,也不是 unknown)
        expect(deployment!.isStale).toBe(true);
        expect(deployment!.state).toBe("healthy");
        expect(deployment!.checkedAt).toEqual(new Date("2026-11-05T10:00:00Z"));

        // 连续失联:不再重复发事件
        const second = await health.probeAll();
        expect(second[0].ok).toBe(false);
        expect(observed).toHaveLength(1);
    });

    it("Target 恢复后先重读应用；应用已停止时不把旧健康状态恢复为当前健康", async () => {
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });
        await health.probeAll();
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://local" });
        const checkedAt = new Date("2026-11-18T10:00:00Z");
        readStatus.mockResolvedValue({ state: "stopped", rawState: "exited", checkedAt });

        const recovered = await health.probeAll();
        expect(recovered[0].ok).toBe(true);
        const deployment = await connection.getRepository(DeploymentEntity).findOne({ where: { deploymentId: "1" } });
        expect(deployment!.isStale).toBe(false);

        const overview = await health.overview();
        expect(overview.targets).toHaveLength(1);
        expect(overview.targets[0].deployments[0]).toMatchObject({
            appName: "member-points",
            envName: "prod",
            state: "stopped",
            isStale: false,
            checkedAt,
        });
        expect(deployment!.attemptPhase).toBe("healthy");
    });

    it("Target 探活成功但应用状态迟迟不返回时，显示未知且只发一次投影超时事件", async () => {
        readStatus.mockImplementation(() => new Promise(() => {}));
        await health.probeAll();
        await health.probeAll();
        const [target] = (await health.overview()).targets;
        expect(target.lastProbeOk).toBe(true);
        expect(target.deployments[0]).toMatchObject({ state: "unknown", isDeploying: false, isStale: false });
        expect(observed).toEqual([expect.objectContaining({ type: "deployment.projection-timeout", deploymentId: "1" })]);
    });

    it("慢速事件订阅方不会阻塞探活或后台状态查询", async () => {
        const publish = jest.fn(() => new Promise<void>(() => {}));
        const withSlowSubscriber = new DeployHealthService(
            connection.getRepository(DeployTargetEntity),
            connection.getRepository(DeploymentEntity),
            connection.getRepository(DeployableAppEntity),
            targetService,
            new DeployHealthEvents({ publish }),
            logService,
            orchestration,
        );
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });
        const [summary] = await withSlowSubscriber.probeAll();
        expect(summary.ok).toBe(false);
        expect(publish).toHaveBeenCalledTimes(1);
        const [target] = (await withSlowSubscriber.overview()).targets;
        expect(target.lastProbeOk).toBe(false);
        expect(target.deployments[0].isStale).toBe(true);
    });
});
