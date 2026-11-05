import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { DeployHealthService } from "../deploy-health.service";
import { DeployTargetService } from "../../targets/deploy-target.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeployableAppEntity } from "../../entities/deployable-app.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";

/**
 * 健康巡检语义(拍板项 6):失联 → 标 stale + 告警(翻转才发,不轰炸),
 * 绝不误报 healthy;恢复 → 清 stale;总览聚合含 stale 标记。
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
    let alerts: { subject: string; text: string }[];
    let targetId: string;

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
        alerts = [];
        const targetRepo = connection.getRepository(DeployTargetEntity);
        const deploymentRepo = connection.getRepository(DeploymentEntity);
        targetService = new DeployTargetService(targetRepo as never, deploymentRepo as never, registry, secrets.service, logService);
        health = new DeployHealthService(
            targetRepo as never, deploymentRepo as never, connection.getRepository(DeployableAppEntity) as never,
            targetService,
            { send: async (input) => { alerts.push(input); } },
            logService,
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
            state: "healthy", checkedAt: new Date("2026-11-05T10:00:00Z"), isStale: false,
        }));
    });

    afterEach(async () => { await connection?.close(); });

    it("失联:投影标 stale + 告警到达,不误报 healthy;连续失败不重复告警", async () => {
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });

        const first = await health.probeAll();
        expect(first[0].ok).toBe(false);
        expect(first[0].alerted).toBe(true);
        expect(alerts).toHaveLength(1);
        expect(alerts[0].subject).toContain("失联");

        const deployment = await connection.getRepository(DeploymentEntity).findOne({ where: { deploymentId: "1" } });
        // stale + 最后已知状态原样保留(不是 healthy 改写,也不是 unknown)
        expect(deployment!.isStale).toBe(true);
        expect(deployment!.state).toBe("healthy");
        expect(deployment!.checkedAt).toEqual(new Date("2026-11-05T10:00:00Z"));

        // 连续失联:不再重复告警
        const second = await health.probeAll();
        expect(second[0].ok).toBe(false);
        expect(second[0].alerted).toBe(false);
        expect(alerts).toHaveLength(1);
    });

    it("恢复探活:清 stale;总览聚合含 stale/时间戳标记", async () => {
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });
        await health.probeAll();
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://local" });

        const recovered = await health.probeAll();
        expect(recovered[0].ok).toBe(true);
        const deployment = await connection.getRepository(DeploymentEntity).findOne({ where: { deploymentId: "1" } });
        expect(deployment!.isStale).toBe(false);

        const overview = await health.overview();
        expect(overview.targets).toHaveLength(1);
        expect(overview.targets[0].deployments[0]).toMatchObject({
            appName: "member-points",
            envName: "prod",
            isStale: false,
            checkedAt: new Date("2026-11-05T10:00:00Z"),
        });
    });

    it("告警通道未配置:alertError 显式暴露,不静默吞掉", async () => {
        const failing = new DeployHealthService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            connection.getRepository(DeployableAppEntity) as never,
            targetService,
            { send: () => Promise.reject(new Error("ALERT_CHANNEL_UNCONFIGURED")) },
            logService,
        );
        await connection.getRepository(DeployTargetEntity).update({ targetId }, { baseUrl: "fake://dead" });
        const summary = await failing.probeAll();
        expect(summary[0].alerted).toBe(false);
        expect(summary[0].alertError).toBe("ALERT_CHANNEL_UNCONFIGURED");
    });
});
