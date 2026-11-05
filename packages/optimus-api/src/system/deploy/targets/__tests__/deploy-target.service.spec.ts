import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { DeployTargetService } from "../deploy-target.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";

/**
 * Target 生命周期(任务 3.2):握手失败不留半成品、凭据 write-only、
 * 轮换版本化、停用只拒新部署、移除默认保留供应商资源。
 */

function fakeSecrets() {
    const store = new Map<string, string>();
    const writes: string[] = [];
    return {
        store, writes,
        service: {
            resolve: async (ref: string, env: string) => {
                const value = store.get(`${ref}|${env}`);
                if (value === undefined) throw new NotFoundException("SECRET_NOT_FOUND");
                return value;
            },
            writeInternal: async (ref: string, env: string, value: string) => {
                writes.push(ref);
                store.set(`${ref}|${env}`, value);
                return { version: writes.filter((r) => r === ref).length };
            },
        } as never,
    };
}

const logService = { createLog: async () => null } as never;
const actor = { id: "1" };

describe("DeployTargetService", () => {
    let connection: Connection;
    let secrets: ReturnType<typeof fakeSecrets>;
    let service: DeployTargetService;

    beforeEach(async () => {
        connection = await createConnection({
            name: `deploy-target-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [DeployTargetEntity, DeploymentEntity],
            synchronize: true,
        });
        secrets = fakeSecrets();
        service = new DeployTargetService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            new DeployDriverRegistry(),
            secrets.service,
            logService,
        );
    });

    afterEach(async () => { await connection?.close(); });

    it("接入成功:凭据 write-only 入密钥管理,响应只有引用句柄", async () => {
        const row = await service.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok-plain",
        }) as Record<string, unknown>;
        expect(row.credentialRef).toBe("deploy-targets/TOKEN_LOCAL");
        expect(JSON.stringify(row)).not.toContain("tok-plain");
        expect(secrets.store.get("deploy-targets/TOKEN_LOCAL|default")).toBe("tok-plain");
    });

    it("握手失败不留半成品:不写密钥、不建行", async () => {
        await expect(service.create(actor, {
            name: "dead", driverKey: "fake", baseUrl: "fake://dead", credentialToken: "tok",
        })).rejects.toThrow(/HANDSHAKE_FAILED/);
        expect(secrets.writes).toHaveLength(0);
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(0);
    });

    it("token 轮换:同一引用追加新值(write-only)", async () => {
        const row = await service.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok-1",
        }) as { targetId: string };
        await service.rotateToken(actor, row.targetId, "tok-2");
        expect(secrets.store.get("deploy-targets/TOKEN_LOCAL|default")).toBe("tok-2");
    });

    it("移除默认保留供应商资源;teardown 需显式确认", async () => {
        const row = await service.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok",
        }) as { targetId: string };
        // 默认移除:不抛错、不触供应商(fake://dead 会让 driver.remove 抛错——这里用活着的 target 保证「未调用拆除」路径成功)
        const result = await service.remove(actor, row.targetId, false);
        expect(result).toEqual({ removed: true, teardown: false });
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(0);
    });

    it("探活更新 lastProbe;停用只拒新部署(编排层)而投影继续", async () => {
        const row = await service.create(actor, {
            name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok",
        }) as { targetId: string };
        const probe = await service.probe(row.targetId);
        expect(probe.ok).toBe(true);
        const disabled = await service.disable(actor, row.targetId) as { state: string };
        expect(disabled.state).toBe("disabled");
    });
});
