import "reflect-metadata";
import { randomBytes } from "crypto";
import { Connection, createConnection } from "typeorm";
import { SecretsService, SecretActor, SecretWriteConflictError, SECRET_GROUP_NAME_INDEX, isSecretGroupNameConflict } from "../secrets.service";
import { SecretGroupEntity } from "../entities/secret-group.entity";
import { SecretEntity } from "../entities/secret.entity";
import { SecretValueEntity } from "../entities/secret-value.entity";
import { SecretEnvironmentEntity } from "../entities/secret-environment.entity";
import { SecretBindingEntity } from "../entities/secret-binding.entity";

process.env.AUTH_SECRET_ENCRYPTION_KEY = randomBytes(32).toString("base64");

const admin: SecretActor = { id: "1", type: "admin" };

function mockPerms(codes: string[]) {
    return { findUserPermissionCodes: jest.fn().mockResolvedValue(codes) } as never;
}

function mockAudit() {
    const calls: { action: string; target: string; status: string }[] = [];
    return {
        calls,
        service: {
            createLog: jest.fn(async (log: any) => { calls.push({ action: log.action, target: log.afterData?.target, status: log.status }); }),
        } as never,
    };
}

describe("SecretsService", () => {
    let connection: Connection;

    function makeService(perms: string[], audit = mockAudit()) {
        const service = new SecretsService(
            connection.getRepository(SecretGroupEntity) as never,
            connection.getRepository(SecretEntity) as never,
            connection.getRepository(SecretValueEntity) as never,
            connection.getRepository(SecretEnvironmentEntity),
            connection.getRepository(SecretBindingEntity),
            audit.service,
            mockPerms(perms),
        );
        return { service, audit };
    }

    beforeEach(async () => {
        connection = await createConnection({
            name: `secrets-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [SecretGroupEntity, SecretEntity, SecretValueEntity, SecretEnvironmentEntity, SecretBindingEntity],
            synchronize: true,
        });
    });

    afterEach(async () => { await connection?.close(); });

    const ALL = ["platform:secrets:read", "platform:secrets:write", "platform:secrets:rotate"];

    it("默认只有 default，空环境可新建、改显示名及删除，名称冲突不会覆盖", async () => {
        const { service } = makeService(ALL);
        await expect(service.listEnvironments(admin)).resolves.toEqual([{ name: "default", label: null, inUse: false }]);
        await service.createEnvironment(admin, "staging", "预览");
        await expect(service.createEnvironment(admin, "staging", "duplicate")).rejects.toThrow("ENVIRONMENT_EXISTS");
        await service.updateEnvironment(admin, "staging", "预发布");
        await service.updateEnvironment(admin, "default", "默认");
        await expect(service.listEnvironments(admin)).resolves.toEqual([
            { name: "default", label: "默认", inUse: false }, { name: "staging", label: "预发布", inUse: false },
        ]);
        await expect(service.deleteEnvironment(admin, "default")).rejects.toThrow("DEFAULT_ENVIRONMENT_REQUIRED");
        await service.deleteEnvironment(admin, "staging");
        await expect(service.listEnvironments(admin)).resolves.toHaveLength(1);
    });

    it("内部部署可以引入环境，后台不能删除已有版本的环境", async () => {
        const { service } = makeService(ALL);
        await service.writeInternal("deploy-env/GEN_EXAMPLE", "preview-pr", "synthetic", "deploy-test");
        await expect(service.listEnvironments(admin)).resolves.toEqual([
            { name: "default", label: null, inUse: false }, { name: "preview-pr", label: null, inUse: true },
        ]);
        await service.updateEnvironment(admin, "preview-pr", "Review");
        await expect(service.deleteEnvironment(admin, "preview-pr")).rejects.toThrow("ENVIRONMENT_IN_USE");
        await expect(service.resolve("deploy-env/GEN_EXAMPLE", "preview-pr", "deploy-test")).resolves.toBe("synthetic");
    });

    it("建组→建键→写值→清单只露元数据,明文不回读", async () => {
        const { service } = makeService(ALL);
        await service.createGroup(admin, "ai-providers", "AI 供应商密钥");
        await service.createSecret(admin, "ai-providers", "OPENAI_API_KEY", "生产 key");
        const { version } = await service.writeValue(admin, "ai-providers", "OPENAI_API_KEY", "default", "sk-test-plaintext");
        expect(version).toBe(1);

        const meta = await service.secretMetadata(admin, "ai-providers", "OPENAI_API_KEY");
        expect(meta.envs).toEqual([expect.objectContaining({ env: "default", version: 1 })]);
        expect(JSON.stringify(meta)).not.toContain("sk-test-plaintext");

        // 数据库中只有密文
        const raw = await connection.query(`SELECT encrypted_payload FROM op_secret_value`);
        expect(raw[0].encrypted_payload).not.toContain("sk-test-plaintext");

        // 内部解析可解密回原文
        await expect(service.resolve("ai-providers/OPENAI_API_KEY", "default", "deploy-test")).resolves.toBe("sk-test-plaintext");
    });

    it("写值追加版本:旧版本保留且失活,新版本激活", async () => {
        const { service } = makeService(ALL);
        await service.createGroup(admin, "ai-providers");
        await service.createSecret(admin, "ai-providers", "OPENAI_API_KEY");
        await service.writeValue(admin, "ai-providers", "OPENAI_API_KEY", "default", "v1-secret");
        const { version } = await service.writeValue(admin, "ai-providers", "OPENAI_API_KEY", "default", "v2-secret");
        expect(version).toBe(2);

        const rows = await connection.query(`SELECT version, is_active FROM op_secret_value ORDER BY version`);
        expect(rows).toEqual([
            { version: 1, is_active: 0 },
            { version: 2, is_active: 1 },
        ]);
        await expect(service.resolve("ai-providers/OPENAI_API_KEY", "default", "test")).resolves.toBe("v2-secret");
    });

    it("环境隔离:staging 与 prod 各自的值互不影响;缺环境值解析失败", async () => {
        const { service } = makeService(ALL);
        await service.createGroup(admin, "g1");
        await service.createSecret(admin, "g1", "K");
        await expect(service.writeValue(admin, "g1", "K", "prod", "prod-value")).rejects.toThrow("ENVIRONMENT_NOT_FOUND");
        await service.createEnvironment(admin, "prod");
        await service.createEnvironment(admin, "staging");
        await service.writeValue(admin, "g1", "K", "prod", "prod-value");
        await expect(service.resolve("g1/K", "staging", "test")).rejects.toThrow("SECRET_ENV_VALUE_MISSING");
        await service.writeValue(admin, "g1", "K", "staging", "stage-value");
        await service.writeValue(admin, "g1", "K", "staging", "stage-v2", true);
        await expect(service.resolve("g1/K", "staging", "test")).resolves.toBe("stage-v2");
        await expect(service.resolve("g1/K", "prod", "test")).resolves.toBe("prod-value");
    });

    it("权限:无 secrets:write 不能写,无 secrets:read 不能列,超管 * 全通", async () => {
        const reader = makeService(["platform:secrets:read"]);
        await expect(reader.service.createGroup(admin, "x")).rejects.toThrow("PERMISSION_DENIED");
        await expect(reader.service.createEnvironment(admin, "x")).rejects.toThrow("PERMISSION_DENIED");
        const writer = makeService(["platform:secrets:write"]);
        await expect(writer.service.listGroups(admin)).rejects.toThrow("PERMISSION_DENIED");
        await expect(writer.service.listEnvironments(admin)).rejects.toThrow("PERMISSION_DENIED");
        const superAdmin = makeService(["*"]);
        await superAdmin.service.createGroup(admin, "ok-group");
        await expect(superAdmin.service.listGroups(admin)).resolves.toHaveLength(1);
    });

    it("轮换走独立能力码:secrets:write 不能 rotate", async () => {
        const { service } = makeService(["platform:secrets:write"]);
        await service.createGroup(admin, "g1");
        await service.createSecret(admin, "g1", "K");
        await expect(service.writeValue(admin, "g1", "K", "prod", "v", true)).rejects.toThrow("PERMISSION_DENIED");
    });

    it("组内键名冲突与非法输入", async () => {
        const { service } = makeService(ALL);
        await service.createGroup(admin, "g1");
        await expect(service.createGroup(admin, "g1")).rejects.toThrow("GROUP_EXISTS");
        await service.createSecret(admin, "g1", "KEY_A");
        await expect(service.createSecret(admin, "g1", "KEY_A")).rejects.toThrow("SECRET_EXISTS");
        await expect(service.createSecret(admin, "g1", "1BAD")).rejects.toThrow("INVALID_KEY_NAME");
        await expect(service.createGroup(admin, "Bad_Name")).rejects.toThrow("INVALID_GROUP_NAME");
    });

    it("删除分组级联删除键与值", async () => {
        const { service } = makeService(ALL);
        await service.createGroup(admin, "g1");
        await service.createSecret(admin, "g1", "K");
        await service.writeValue(admin, "g1", "K", "default", "v");
        await service.deleteGroup(admin, "g1");
        expect(await connection.query(`SELECT COUNT(*) AS c FROM op_secret_value`)).toEqual([{ c: 0 }]);
        await expect(service.resolve("g1/K", "default", "test")).rejects.toThrow("SECRET_NOT_FOUND");
    });

    it("审计:写、删、解析均留痕且不记值", async () => {
        const audit = mockAudit();
        const { service } = makeService(ALL, audit);
        await service.createGroup(admin, "g1");
        await service.createSecret(admin, "g1", "K");
        await service.writeValue(admin, "g1", "K", "default", "super-secret-value");
        await service.resolve("g1/K", "default", "deploy-test");

        const actions = audit.calls.map((c) => c.action);
        expect(actions).toEqual(expect.arrayContaining(["create-group", "create-secret", "write-value", "resolve"]));
        const serialized = JSON.stringify(audit.calls);
        expect(serialized).not.toContain("super-secret-value");
    });

    it("writeInternal SPI:自动建组/键、版本化追加、与 resolve 往返", async () => {
        const audit = mockAudit();
        const { service } = makeService(ALL, audit);
        // 分组/键不存在时自动建立(write-only 只添不读)
        const first = await service.writeInternal("deploy-targets/TOKEN_LOCAL", "default", "tok-1", "deploy-target:local");
        expect(first.version).toBe(1);
        await expect(service.resolve("deploy-targets/TOKEN_LOCAL", "default", "deploy:local")).resolves.toBe("tok-1");
        // 轮换:版本追加,resolve 拿到新值
        const second = await service.writeInternal("deploy-targets/TOKEN_LOCAL", "default", "tok-2", "deploy-target-rotate:local");
        expect(second.version).toBe(2);
        await expect(service.resolve("deploy-targets/TOKEN_LOCAL", "default", "deploy:local")).resolves.toBe("tok-2");
        // 审计留痕且不记值
        const serialized = JSON.stringify(audit.calls);
        expect(serialized).not.toContain("tok-1");
        expect(serialized).not.toContain("tok-2");
    });

    it("writeInternal:非法引用与非法值拒绝", async () => {
        const { service } = makeService(ALL);
        await expect(service.writeInternal("bad ref", "default", "v", "c")).rejects.toThrow("INVALID_REF");
        await expect(service.writeInternal("deploy-env/GEN_X", "default", "", "c")).rejects.toThrow("INVALID_SECRET_VALUE");
    });

    it("冲突分类:只认 op_secret_group.name 的唯一冲突,其他 unique 不算可重试冲突", () => {
        const secretIndex = new (require("typeorm").DefaultNamingStrategy)().indexName("op_secret", ["group_id", "key_name"]);
        // PostgreSQL:分组名哈希索引名命中。
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX } })).toBe(true);
        // PostgreSQL: 约束名命中分组名索引,但驱动明确指出它属于另一张表 —— 必须拒绝。
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX, table: "op_deploy_target" } })).toBe(false);
        // 表名一致(含 schema 前缀)时仍命中。
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX, table: "op_secret_group" } })).toBe(true);
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX, table: "public.op_secret_group" } })).toBe(true);
        // MySQL 8:约束名带 schema 前缀,只比对末段。
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY", constraint: `mosaic.${SECRET_GROUP_NAME_INDEX}` } })).toBe(true);
        // MySQL(mysql2 实际形态):不暴露 constraint 字段,sqlMessage 形如 Duplicate entry ... for key <q>table.index<q>。
        const q = String.fromCharCode(39);
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY",
            message: `Duplicate entry ${q}deploy-targets${q} for key ${q}op_secret_group.${SECRET_GROUP_NAME_INDEX}${q}` } })).toBe(true);
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY",
            message: `Duplicate entry ${q}x${q} for key ${q}op_secret.${secretIndex}${q}` } })).toBe(false);
        // SQLite:无 constraint 字段,按 message 里的 "table.column" 识别。
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_secret_group.name" })).toBe(true);
        // SQLite:必须精确匹配列集合 —— 复合索引、别表同名列、前缀相同的列、主键都不算分组名冲突。
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_secret_group.name, op_secret_group.created_by" })).toBe(false);
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_deploy_target.name" })).toBe(false);
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_secret_group.name_suffix" })).toBe(false);
        // SQLite:驱动给出未知 constraint 时不得再回落到 message 子串猜测。
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", constraint: "sqlite_autoindex_op_secret_group_2", message: "UNIQUE constraint failed: op_secret_group.name" })).toBe(false);
        // MySQL:for key 指向别表的同名索引或本表无关索引,不得误判。
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY",
            message: `Duplicate entry ${q}deploy-targets${q} for key ${q}op_deploy_target.${SECRET_GROUP_NAME_INDEX}${q}` } })).toBe(false);
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY",
            message: `Duplicate entry ${q}x${q} for key ${q}op_secret_group.IDX_0000000000000000000000000000000000000${q}` } })).toBe(false);
        expect(isSecretGroupNameConflict({ driverError: { code: "ER_DUP_ENTRY", message: "Duplicate entry without a key clause" } })).toBe(false);
        // 其他 unique 一律 false:secret 键、value 版本、主键、不相关索引。
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: secretIndex } })).toBe(false);
        expect(isSecretGroupNameConflict({ driverError: { code: "23505", constraint: "op_secret_value_pkey" } })).toBe(false);
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_PRIMARYKEY", message: "UNIQUE constraint failed: op_secret_group.group_id" })).toBe(false);
        expect(isSecretGroupNameConflict({ code: "SQLITE_CONSTRAINT_UNIQUE", message: "UNIQUE constraint failed: op_secret.key_name" })).toBe(false);
        // 非 unique 错误与空值都不算冲突。
        expect(isSecretGroupNameConflict(new Error("connection refused"))).toBe(false);
        expect(isSecretGroupNameConflict(undefined)).toBe(false);
    });

    it("真实 SQLite 驱动错误:分组名冲突命中,同 ref 键冲突与主键冲突不命中", async () => {
        const groups = connection.getRepository(SecretGroupEntity);
        await groups.save(groups.create({ name: "deploy-targets", description: null, createdBy: null }));
        // 真实 better-sqlite3 + TypeORM 包装后的错误形态(不是手造对象)。
        const groupNameError = await groups.save(groups.create({ name: "deploy-targets", description: null, createdBy: null })).catch(error => error);
        expect(String(groupNameError.message)).toMatch(/UNIQUE constraint failed/);
        expect(isSecretGroupNameConflict(groupNameError)).toBe(true);

        // 同一 ref 的 (group_id,key_name) 唯一冲突:真实形态下不得被误判为分组名冲突(否则会错误重试)。
        const { service } = makeService(ALL);
        await service.writeInternal("deploy-targets/SAME_KEY", "default", "v1", "fixture:a");
        const secrets = connection.getRepository(SecretEntity);
        const group = await groups.findOne({ where: { name: "deploy-targets" } });
        const keyError = await secrets.save(secrets.create({ groupId: group!.groupId, keyName: "SAME_KEY", note: null, ownerType: null, ownerId: null }))
            .catch(error => error);
        expect(String(keyError.message)).toMatch(/UNIQUE constraint failed/);
        expect(isSecretGroupNameConflict(keyError)).toBe(false);

        // 主键冲突:同样不得命中。TypeORM save 带已有主键会走 UPDATE,故用原生 INSERT 显式复用主键。
        const existing = await secrets.findOne({ where: { groupId: group!.groupId, keyName: "SAME_KEY" } });
        const pkError = await connection.query(
            "INSERT INTO op_secret (secret_id, group_id, key_name, label, note, owner_type, owner_id, created_by, created_at, updated_at) VALUES (?, ?, ?, NULL, NULL, NULL, NULL, NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)",
            [existing!.secretId, group!.groupId, "OTHER_KEY"],
        ).catch(error => error);
        expect(String(pkError.message)).toMatch(/UNIQUE constraint failed|PRIMARY KEY/);
        expect(isSecretGroupNameConflict(pkError)).toBe(false);
    });

    it("自开事务:无关 unique 冲突原样传播、不重试、不包装", async () => {
        const { service } = makeService(ALL);
        // 注入点:让 transaction 包装器抛出一个真实的"无关 unique"错误(与 op_secret_group.name 无关),
        // 断言它被原样抛出且只尝试一次,既不进入重试循环也不被包装成 SecretWriteConflictError。
        const unrelated = Object.assign(new Error("duplicate key value violates unique constraint"), {
            code: "23505", driverError: { code: "23505", constraint: "op_secret_value_pkey" },
        });
        const transactionSpy = jest.spyOn(service["values"].manager, "transaction");
        transactionSpy.mockRejectedValueOnce(unrelated);
        await expect(service.writeInternal("deploy-targets/TOKEN_INJECT", "default", "tok", "fixture:a"))
            .rejects.toBe(unrelated);
        // 关键断言:无关 unique 不得进入重试循环 —— transaction 只被调用一次。
        expect(transactionSpy).toHaveBeenCalledTimes(1);
        transactionSpy.mockRestore();
    });

    it("外部事务:无关 unique 冲突原样传播,不被包装成 SecretWriteConflictError", async () => {
        const { service } = makeService(ALL);
        // 外部事务内抛出与分组名无关的 unique:必须原样传播,不得包装成可重试冲突。
        const unrelated = Object.assign(new Error("duplicate key value violates unique constraint"), {
            code: "23505", driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX },
        });
        unrelated.driverError.constraint = "op_secret_value_pkey";
        const rejected = await service.writeInternal("deploy-targets/TOKEN_TX", "default", "tok", "fixture:a", {
            getRepository: () => ({ findOne: async () => undefined, save: async () => { throw unrelated; }, create: (row: unknown) => row }),
        } as never).catch(error => error);
        expect(rejected).toBe(unrelated);
        expect(rejected).not.toBeInstanceOf(SecretWriteConflictError);
        // 对照:外部事务里真正的分组名冲突仍应被包装,供调用方整体回滚后外层重试。
        const groupConflict = Object.assign(new Error("duplicate key value violates unique constraint"), {
            code: "23505", driverError: { code: "23505", constraint: SECRET_GROUP_NAME_INDEX },
        });
        const wrapped = await service.writeInternal("deploy-targets/TOKEN_TX", "default", "tok", "fixture:a", {
            getRepository: () => ({ findOne: async () => undefined, save: async () => { throw groupConflict; }, create: (row: unknown) => row }),
        } as never).catch(error => error);
        expect(wrapped).toBeInstanceOf(SecretWriteConflictError);
    });
});
