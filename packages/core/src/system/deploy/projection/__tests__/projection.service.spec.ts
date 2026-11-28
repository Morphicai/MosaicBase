import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { DeploymentProjectionService } from "../projection.service";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { FakeDeployDriver } from "../../contract/fake-driver";
import {
    DeployHandle, DeployInput, DeploySupplierDriver, SupplierTargetConfig,
} from "../../contract/supplier-contract";

const TARGET: SupplierTargetConfig = { baseUrl: "fake://local", token: "t" };
const DEAD_TARGET: SupplierTargetConfig = { baseUrl: "fake://dead", token: "t" };
const HANDLE: DeployHandle = { supplierAppId: "fake-notes-prod", url: null };

function deployInput(): DeployInput {
    return {
        appName: "notes",
        envName: "prod",
        source: { type: "git", url: "https://example.com/org/notes.git" },
        build: { pack: "node" },
        envs: {},
        domains: ["notes.example.com"],
        volumes: [],
    };
}

/** 永不返回 readStatus 的 driver:模拟轮询超时路径(投影服务只消费 readStatus)。 */
function hangingDriver(): DeploySupplierDriver {
    return {
        driverKey: "fake",
        readStatus: () => new Promise(() => undefined),
    } as unknown as DeploySupplierDriver;
}

describe("DeploymentProjectionService", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `deploy-projection-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [DeploymentEntity],
            synchronize: true,
        });
    });

    afterEach(async () => { await connection?.close(); });

    function makeService(pollTimeoutMs = 30) {
        return new DeploymentProjectionService(
            connection.getRepository(DeploymentEntity),
            { pollTimeoutMs },
        );
    }

    async function seedDeployment(): Promise<DeploymentEntity> {
        const repo = connection.getRepository(DeploymentEntity);
        return repo.save(repo.create({
            appId: "1",
            targetId: "1",
            envName: "prod",
            supplierAppId: HANDLE.supplierAppId,
            state: "unknown",
            isDeploying: true,
        }));
    }

    it("成功路径:落归一化状态与时间戳,清 stale", async () => {
        const service = makeService();
        const driver = new FakeDeployDriver();
        await driver.ensureApp(TARGET, deployInput());
        const deployment = await seedDeployment();
        deployment.isStale = true;

        const outcome = await service.pollOnce(deployment, driver, TARGET, HANDLE);
        expect(outcome.alert).toBeNull();
        expect(outcome.fresh).toBe(true);
        expect(outcome.record.state).toBe("healthy");
        expect(outcome.record.stateRaw).toBe("running");
        expect(outcome.record.checkedAt).toBeInstanceOf(Date);
        expect(outcome.record.isStale).toBe(false);
    });

    it("失联路径:保留最后已知状态并标 stale,告警 SUPPLIER_UNREACHABLE,绝不改写 healthy", async () => {
        const service = makeService();
        const driver = new FakeDeployDriver();
        const deployment = await seedDeployment();
        // 先成功读一次,建立「最后已知状态」
        await driver.ensureApp(TARGET, deployInput());
        await service.pollOnce(deployment, driver, TARGET, HANDLE);
        const knownCheckedAt = deployment.checkedAt;

        // 换不可达目标:失联
        const outcome = await service.pollOnce(deployment, driver, DEAD_TARGET, HANDLE);
        expect(outcome.alert).toBe("SUPPLIER_UNREACHABLE");
        expect(outcome.fresh).toBe(false);
        expect(outcome.record.isStale).toBe(true);
        // 最后已知状态与时间戳原样保留
        expect(outcome.record.state).toBe("healthy");
        expect(outcome.record.checkedAt).toEqual(knownCheckedAt);
    });

    it("超时路径:投影转 unknown 且清 deploying(不悬停),告警 PROJECTION_TIMEOUT", async () => {
        const service = makeService(20);
        const deployment = await seedDeployment();
        expect(deployment.isDeploying).toBe(true);

        const outcome = await service.pollOnce(deployment, hangingDriver(), TARGET, HANDLE);
        expect(outcome.alert).toBe("PROJECTION_TIMEOUT");
        expect(outcome.fresh).toBe(false);
        expect(outcome.record.state).toBe("unknown");
        expect(outcome.record.isDeploying).toBe(false);
    });

    it("stopped≠failed:静默态原样投影,不产生告警", async () => {
        const service = makeService();
        const driver = new FakeDeployDriver();
        const handle = await driver.ensureApp(TARGET, deployInput());
        const deployment = await seedDeployment();
        deployment.supplierAppId = handle.supplierAppId;
        driver.forceStopped(handle);

        const outcome = await service.pollOnce(deployment, driver, TARGET, handle);
        expect(outcome.alert).toBeNull();
        expect(outcome.record.state).toBe("stopped");
        expect(outcome.record.stateRaw).toBe("exited");
    });
});
