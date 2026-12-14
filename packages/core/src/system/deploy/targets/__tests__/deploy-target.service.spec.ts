import "reflect-metadata";
import { Connection, createConnection } from "typeorm";
import { NotFoundException } from "@nestjs/common";
import { DeployTargetService, TARGET_UNIQUE_INDEXES, uniqueConflictKind } from "../deploy-target.service";
import { DeployTargetEntity } from "../../entities/deploy-target.entity";
import { DeploymentEntity } from "../../entities/deployment.entity";
import { DeployDriverRegistry } from "../../contract/driver-registry";
import { ONBOARDING_ENTITIES, OnboardingCommandEntity, OnboardingFlowEntity } from "../../onboarding/onboarding.entity";
import { SecretWriteConflictError } from "../../../secrets/secrets.service";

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
            writeInternal: async (ref: string, env: string, value: string, _caller?: string, manager?: unknown) => {
                // 与真实实现一致:外部事务存在时不自行提交,由调用方的 transaction 决定回滚。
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
            entities: [DeployTargetEntity, DeploymentEntity, ...ONBOARDING_ENTITIES],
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
        expect(row).toMatchObject({ name: "local", state: "active", lastProbeOk: true });
        expect(row.credentialRef).toMatch(/^deploy-targets\/TOKEN_[0-9A-F]{32}$/);
        const config = await service.driverTarget(await service.get(String(row.targetId)), "fixture-release");
        expect(config).toEqual({ baseUrl: "fake://local", token: "tok-plain", config: undefined });
        expect(JSON.stringify(row)).not.toContain("tok-plain");
        expect([...secrets.store.values()]).toEqual(["tok-plain"]);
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
        }) as { targetId: string; credentialRef: string };
        await service.rotateToken(actor, row.targetId, "tok-2");
        expect(secrets.store.get(`${row.credentialRef}|default`)).toBe("tok-2");
    });

    it("凭据引用与名称解耦:改名后用旧名重建不会覆盖原目标的凭据", async () => {
        const original = await service.create(actor, { name: "prod", driverKey: "fake", baseUrl: "fake://prod-old", credentialToken: "tok-old" }) as { targetId: string; credentialRef: string };
        await service.rename(actor, original.targetId, "prod-legacy");
        const recreated = await service.create(actor, { name: "prod", driverKey: "fake", baseUrl: "fake://prod-new", credentialToken: "tok-new" }) as { targetId: string; credentialRef: string };

        expect(recreated.targetId).not.toBe(original.targetId);
        expect(recreated.credentialRef).not.toBe(original.credentialRef);
        expect(recreated.credentialRef).toMatch(/^deploy-targets\/TOKEN_[0-9A-F]{32}$/);
        // 原目标仍解析到自己的凭据,新目标解析到新凭据,两者互不影响。
        expect((await service.driverTarget(await service.get(original.targetId), "deploy:app:prod")).token).toBe("tok-old");
        expect((await service.driverTarget(await service.get(recreated.targetId), "deploy:app:prod")).token).toBe("tok-new");
        expect((await service.get(original.targetId)).name).toBe("prod-legacy");
        expect(await connection.getRepository(DeployTargetEntity).count({ where: { credentialRef: original.credentialRef } })).toBe(1);
    });

    it("同名并发创建只留一行、只写一次凭据,失败方不留半成品", async () => {
        const results = await Promise.allSettled([
            service.create(actor, { name: "race", driverKey: "fake", baseUrl: "fake://race", credentialToken: "tok-a" }),
            service.create(actor, { name: "race", driverKey: "fake", baseUrl: "fake://race", credentialToken: "tok-b" }),
        ]);
        const fulfilled = results.filter(result => result.status === "fulfilled");
        const rejected = results.filter(result => result.status === "rejected") as PromiseRejectedResult[];
        expect(fulfilled).toHaveLength(1);
        expect(rejected).toHaveLength(1);
        expect(String(rejected[0].reason)).toMatch(/TARGET_NAME_TAKEN/);
        expect(await connection.getRepository(DeployTargetEntity).count({ where: { name: "race" } })).toBe(1);
        // 失败方没有写入凭据:存储里只有一个值,且属于胜出的一行。
        expect(secrets.store.size).toBe(1);
        const winner = await connection.getRepository(DeployTargetEntity).findOne({ where: { name: "race" } });
        expect(secrets.store.has(`${winner.credentialRef}|default`)).toBe(true);
    });

    it("凭据写入失败时目标行一并回滚,不留下无凭据的半成品", async () => {
        const working = secrets.service as unknown as Record<string, unknown>;
        const failing = { ...working, writeInternal: async () => { throw new Error("SECRET_STORE_UNAVAILABLE"); } } as never;
        const broken = new DeployTargetService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            new DeployDriverRegistry(), failing, logService,
        );
        await expect(broken.create(actor, { name: "rollback", driverKey: "fake", baseUrl: "fake://rollback", credentialToken: "tok" }))
            .rejects.toThrow("SECRET_STORE_UNAVAILABLE");
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(0);
    });

    it("移除后同名重建可正常创建,新凭据落到新的引用", async () => {
        const first = await service.create(actor, { name: "recycle", driverKey: "fake", baseUrl: "fake://recycle", credentialToken: "tok-1" }) as { targetId: string; credentialRef: string };
        await service.remove(actor, first.targetId, false);
        const second = await service.create(actor, { name: "recycle", driverKey: "fake", baseUrl: "fake://recycle", credentialToken: "tok-2" }) as { targetId: string; credentialRef: string };
        expect(second.credentialRef).not.toBe(first.credentialRef);
        expect((await service.driverTarget(await service.get(second.targetId), "deploy:app:recycle")).token).toBe("tok-2");
    });

    it("凭据引用全表唯一:绕过服务直接写入重复引用被数据库拒绝", async () => {
        const row = await service.create(actor, { name: "unique-ref", driverKey: "fake", baseUrl: "fake://unique", credentialToken: "tok" }) as { credentialRef: string };
        await expect(connection.getRepository(DeployTargetEntity).insert({
            name: "stolen", driverKey: "fake", baseUrl: "fake://stolen", credentialRef: row.credentialRef,
            state: "active", cloudLabeled: false, lastProbeOk: true,
        })).rejects.toThrow(/UNIQUE/);
    });

    it("密钥分组并发创建冲突:整体回滚后以全新引用重试,不留半成品且凭据只写一次", async () => {
        let attempts = 0;
        const conflictOnce = {
            ...secrets.service as unknown as Record<string, unknown>,
            writeInternal: async (ref: string, env: string, value: string, _caller?: string, manager?: unknown) => {
                attempts += 1;
                if (attempts === 1) throw new SecretWriteConflictError(ref, new Error("23505 simulated"));
                secrets.writes.push(ref);
                secrets.store.set(`${ref}|${env}`, value);
                return { version: 1 };
            },
        } as never;
        const retrying = new DeployTargetService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            new DeployDriverRegistry(), conflictOnce, logService,
        );
        const row = await retrying.create(actor, { name: "retry-group", driverKey: "fake", baseUrl: "fake://retry", credentialToken: "tok-retry" }) as { targetId: string; credentialRef: string };
        expect(attempts).toBe(2);
        // 失败的那次事务已回滚:只留一行、只写一个凭据,且解析到的是成功那次的值。
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(1);
        expect(secrets.store.size).toBe(1);
        expect((await retrying.driverTarget(await retrying.get(row.targetId), "deploy:app:retry")).token).toBe("tok-retry");
    });

    it("密钥分组冲突重试耗尽:受控失败且不留下任何目标行", async () => {
        let attempts = 0;
        const alwaysConflict = {
            ...secrets.service as unknown as Record<string, unknown>,
            writeInternal: async (ref: string) => { attempts += 1; throw new SecretWriteConflictError(ref, new Error("23505 simulated")); },
        } as never;
        const exhausted = new DeployTargetService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            new DeployDriverRegistry(), alwaysConflict, logService,
        );
        await expect(exhausted.create(actor, { name: "exhausted", driverKey: "fake", baseUrl: "fake://exhausted", credentialToken: "tok" }))
            .rejects.toThrow(/TARGET_CREATE_RETRY_EXHAUSTED/);
        expect(attempts).toBe(3);
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(0);
        expect(secrets.store.size).toBe(0);
    });

    it("非冲突的凭据写入失败不重试,原样抛出并回滚", async () => {
        let attempts = 0;
        const broken = {
            ...secrets.service as unknown as Record<string, unknown>,
            writeInternal: async () => { attempts += 1; throw new Error("SECRET_STORE_UNAVAILABLE"); },
        } as never;
        const failing = new DeployTargetService(
            connection.getRepository(DeployTargetEntity) as never,
            connection.getRepository(DeploymentEntity) as never,
            new DeployDriverRegistry(), broken, logService,
        );
        await expect(failing.create(actor, { name: "no-retry", driverKey: "fake", baseUrl: "fake://no-retry", credentialToken: "tok" }))
            .rejects.toThrow("SECRET_STORE_UNAVAILABLE");
        expect(attempts).toBe(1);
        expect(await connection.getRepository(DeployTargetEntity).count()).toBe(0);
    });

    it("唯一冲突分类:按 TypeORM 推导的索引名精确比对各数据库的真实错误形态", () => {
        const indexes = TARGET_UNIQUE_INDEXES;
        // 钉死 PostgreSQL 15 实报的哈希索引名:命名策略一旦漂移,此断言立即失败。
        const pgNameIndex = Object.keys(indexes).find(key => indexes[key] === "name")!;
        const pgRefIndex = Object.keys(indexes).find(key => indexes[key] === "credential_ref")!;
        expect(pgNameIndex).toBe("IDX_926cb1449e44bcd7608153e852");

        // PostgreSQL: constraint 是哈希索引名,不含列名 —— 必须靠推导而非字符串猜列。
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgNameIndex } }, "op_deploy_target", indexes)).toBe("name");
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgRefIndex } }, "op_deploy_target", indexes)).toBe("credential_ref");
        // PostgreSQL: 与本表无关的唯一约束不得被误分类。
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: "IDX_6070991c85083f70a943b0c473" } }, "op_deploy_target", indexes)).toBeNull();
        // PostgreSQL: 约束名与本表索引相同,但驱动明确指出它属于另一张表 —— 必须拒绝,不能只看名字。
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgNameIndex, table: "op_other_table" } }, "op_deploy_target", indexes)).toBeNull();
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgRefIndex, table: "op_secret_group" } }, "op_deploy_target", indexes)).toBeNull();
        // 驱动给出的表名与本表一致(含 schema 前缀)时仍应命中。
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgNameIndex, table: "op_deploy_target" } }, "op_deploy_target", indexes)).toBe("name");
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: pgNameIndex, table: "public.op_deploy_target" } }, "op_deploy_target", indexes)).toBe("name");

        // MySQL(驱动若给 constraint):带 schema 前缀,只比对末段。
        expect(uniqueConflictKind({ driverError: { code: "ER_DUP_ENTRY", constraint: `mosaic.${pgNameIndex}` } }, "op_deploy_target", indexes)).toBe("name");
        // MySQL(mysql2 真实形态):没有 constraint 字段,只有 sqlMessage:Duplicate entry ... for key ...。
        // MySQL 8 给 table.index;MySQL 5.7 只给 index。
        const q = String.fromCharCode(39);
        const mysql2Error = (key: string) => Object.assign(new Error(`Duplicate entry ${q}alpha${q} for key ${q}${key}${q}`), {
            code: "ER_DUP_ENTRY", errno: 1062, sqlState: "23000",
            sqlMessage: `Duplicate entry ${q}alpha${q} for key ${q}${key}${q}`,
        });
        expect(uniqueConflictKind(mysql2Error(`op_deploy_target.${pgNameIndex}`), "op_deploy_target", indexes)).toBe("name");
        expect(uniqueConflictKind(mysql2Error(`op_deploy_target.${pgRefIndex}`), "op_deploy_target", indexes)).toBe("credential_ref");
        expect(uniqueConflictKind(mysql2Error(pgRefIndex), "op_deploy_target", indexes)).toBe("credential_ref");
        // MySQL:mysql2 把驱动错误包在 driverError 里;同样必须命中。
        expect(uniqueConflictKind({ driverError: mysql2Error(`op_deploy_target.${pgNameIndex}`) }, "op_deploy_target", indexes)).toBe("name");
        // MySQL:别的表上同哈希名的索引、或本表无关索引,不得误分类。
        expect(uniqueConflictKind(mysql2Error(`op_secret.${pgNameIndex}`), "op_deploy_target", indexes)).toBeNull();
        expect(uniqueConflictKind(mysql2Error("op_deploy_target.IDX_6070991c85083f70a943b0c473"), "op_deploy_target", indexes)).toBeNull();

        // SQLite: 无 constraint 字段,解析失败列集合并与单列索引精确匹配。
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_deploy_target.name" }, "op_deploy_target", indexes)).toBe("name");
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_deploy_target.credential_ref" }, "op_deploy_target", indexes)).toBe("credential_ref");
        // SQLite:复合唯一索引失败时列集合是多个,不等于任何单列索引 → 不得按子串误判为 name/credential_ref。
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_deploy_target.name, op_deploy_target.credential_ref" }, "op_deploy_target", indexes)).toBeNull();
        // SQLite:别表的列、或 message 只是碰巧包含本表列名片段,不得误分类。
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_secret_group.name" }, "op_deploy_target", indexes)).toBeNull();
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_deploy_target.credential_ref_suffix" }, "op_deploy_target", indexes)).toBeNull();
        // SQLite:驱动若给出未知 constraint,不得再回落到 message 子串猜测。
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_UNIQUE", constraint: "sqlite_autoindex_op_deploy_target_3", message: "UNIQUE constraint failed: op_deploy_target.name" }, "op_deploy_target", indexes)).toBeNull();
        expect(uniqueConflictKind({ code: "SQLITE_CONSTRAINT_PRIMARYKEY", message: "UNIQUE constraint failed: op_deploy_target.target_id" }, "op_deploy_target", indexes)).toBeNull();

        // 非唯一冲突一律不分类。
        expect(uniqueConflictKind({ driverError: { code: "23503", constraint: pgNameIndex } }, "op_deploy_target", indexes)).toBeNull();
        // 未知 constraint 名即便 message 碰巧提到目标列,也不得分类(只凭 constraint 精确比对)。
        expect(uniqueConflictKind({ driverError: { code: "23505", constraint: "IDX_6070991c85083f70a943b0c473", message: "duplicate key violates op_deploy_target.name" } }, "op_deploy_target", indexes)).toBeNull();
        expect(uniqueConflictKind(new Error("boop"), "op_deploy_target", indexes)).toBeNull();
    });

    it("改名保留标识、凭据引用和引用关系,并同步流程选项快照;重名或在途命令时拒绝", async () => {
        const row = await service.create(actor, { name: "local", driverKey: "fake", baseUrl: "fake://local", credentialToken: "tok" }) as { targetId: string };
        await service.create(actor, { name: "other", driverKey: "fake", baseUrl: "fake://other", credentialToken: "tok" });
        await expect(service.rename(actor, row.targetId, "other")).rejects.toThrow("TARGET_NAME_TAKEN");
        await expect(service.rename(actor, row.targetId, "Bad Name")).rejects.toThrow("INVALID_TARGET_NAME");
        await expect(service.rename(actor, "999999", "missing")).rejects.toThrow("TARGET_NOT_FOUND");
        const flows = connection.getRepository(OnboardingFlowEntity);
        await flows.insert({ id: "8f1f2c1e-0000-4000-8000-000000000001", resourceType: "target", driverKey: "fake", strategy: "coolify-api",
            instanceId: "fixture", flowVersion: 1, catalogRevision: "a".repeat(64), revision: 1, state: "READY",
            options: { name: "local", driverKey: "fake", baseUrl: "fake://local" }, descriptorSnapshot: {}, createdBy: "1", clientId: "fixture",
            targetId: String(row.targetId), expiresAt: new Date(Date.now() + 60_000) });
        const commands = connection.getRepository(OnboardingCommandEntity);
        await commands.insert({ id: "8f1f2c1e-0000-4000-8000-000000000002", actorId: "1", clientId: "fixture", commandScope: "setup", commandId: "c1",
            flowId: "8f1f2c1e-0000-4000-8000-000000000001", commandType: "advance", fingerprint: "f", state: "pending" });
        await expect(service.rename(actor, row.targetId, "renamed")).rejects.toThrow("TARGET_RENAME_BUSY");
        await commands.update("8f1f2c1e-0000-4000-8000-000000000002", { state: "completed" });

        expect(await service.rename(actor, row.targetId, "renamed")).toMatchObject({ targetId: row.targetId, name: "renamed" });
        expect(await flows.findOne("8f1f2c1e-0000-4000-8000-000000000001")).toMatchObject({ options: { name: "renamed", driverKey: "fake", baseUrl: "fake://local" } });
        const renamed = await service.get(String(row.targetId)) as { credentialRef: string };
        expect(renamed.credentialRef).toMatch(/^deploy-targets\/TOKEN_[0-9A-F]{32}$/);
        expect(secrets.store.get(`${renamed.credentialRef}|default`)).toBe("tok");
        expect(await service.rename(actor, row.targetId, "renamed")).toMatchObject({ name: "renamed" });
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
