import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { DefaultNamingStrategy, EntityManager, Repository } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../client-auth/auth-secret-cipher";
import { createHash } from "crypto";
import { SensitiveString } from "../../shared/utils/sensitive-string";
import { classifyUniqueConflict, UniqueIndexSpec } from "../../shared/utils/unique-conflict";
import { OperationLogService } from "../../shared/services/operation-log.service";
import type { UserType } from "../../shared/enums/user.enum";
import { PermService } from "../perm/perm.service";
import { SecretGroupEntity } from "./entities/secret-group.entity";
import { SecretEntity } from "./entities/secret.entity";
import { SecretValueEntity } from "./entities/secret-value.entity";
import { SecretEnvironmentEntity } from "./entities/secret-environment.entity";
import { SecretBindingEntity } from "./entities/secret-binding.entity";

/** 键名约束,与 AuthSecretCipher payload 键约束一致。 */
export const SECRET_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** 分组名:小写 slug。 */
export const SECRET_GROUP_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
/** 环境名:自由命名,小写 slug 形态。 */
export const SECRET_ENV_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const APPLICATION_GROUP = /^app-env-([1-9][0-9]{0,19})$/;
const DEFAULT_ENVIRONMENT = "default";
/** 部署 SPI 自开事务时,并发建组冲突的有界重试次数。 */
const WRITE_INTERNAL_MAX_ATTEMPTS = 3;

/**
 * 只有「分组名首次并发创建」被视为可安全重试的冲突:分组行是平台自建的空壳,创建失败的一方
 * 回滚后重新读到已存在的分组即可推进。secret 键 (group_id,key_name) 与 value 版本
 * (secret_id,env,version) 的唯一冲突各自代表真实的写入竞争(两个调用方同时写同一键/同版本),
 * 重试会改变版本语义或掩盖不相关的主键/数据完整性故障,因此原样传播,不在此处重放。
 * 索引名与实体 @Index 由同一 DefaultNamingStrategy 公式生成,按推导名精确比对而非从消息猜列。
 */
const naming = new DefaultNamingStrategy();
export const SECRET_GROUP_TABLE = "op_secret_group";
export const SECRET_GROUP_NAME_INDEX = naming.indexName(SECRET_GROUP_TABLE, ["name"]);
const SECRET_GROUP_NAME_SPEC: UniqueIndexSpec = { name: SECRET_GROUP_NAME_INDEX, columns: ["name"] };

/**
 * 仅识别 op_secret_group.name 的唯一冲突;其余 unique 一律返回 false,调用方原样传播。
 * PostgreSQL 按哈希索引名、MySQL(mysql2)按 for key 的表名与索引名、SQLite 按失败列集合精确匹配;无法精确归因即判否。
 */
export function isSecretGroupNameConflict(error: unknown): boolean {
    return classifyUniqueConflict(error, SECRET_GROUP_TABLE, [SECRET_GROUP_NAME_SPEC]) !== null;
}

/** 加入外部事务时无法在已中止的事务内重试;抛出本错误让调用方整体回滚后在外层重试。 */
export class SecretWriteConflictError extends Error {
    constructor(readonly ref: string, readonly cause: unknown) {
        // message 不含 ref:该错误可能进入日志,引用名也不必回显。
        super("SECRET_WRITE_CONFLICT");
        this.name = "SecretWriteConflictError";
    }
}

/** 通用绑定：资源类型 / 资源 ID / 字段 / 环境的形态约束。 */
const OWNER_TYPE_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const OWNER_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const SECRET_FIELD_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/**
 * 资源类型 → 该资源自身的配置权限码。通用绑定路由同时要求 `platform:secrets:bind`
 * 与此码：绑定权限只说明"能配密钥"，不说明"能改这个资源"。未登记的资源类型不能经通用路由绑定。
 */
const OWNER_PERMISSIONS: Record<string, string> = {
    "message-connection": "platform:messaging:credential",
    "message-hook": "platform:messaging:hook",
};
/** 资源内部调用方标识；消息中心沿用既有保留分组的调用方字符串，其余资源为 `type:id`。 */
function ownerCaller(owner: SecretOwner): string {
    if (owner.type === "message-connection") return `messaging:connection:${owner.id}`;
    if (owner.type === "message-hook") return `messaging:hook:${owner.id}`;
    return `${owner.type}:${owner.id}`;
}

export interface SecretActor { id: string; type: string | UserType; }

export interface SecretMetadata {
    /** 稳定引用 `分组/键名`；数字 ID 不对外。 */
    ref: string;
    groupName: string;
    keyName: string;
    label: string | null;
    note: string | null;
    envs: { env: string; version: number; updatedAt: string }[];
    /** 资源专用归属；null 表示共享密钥。 */
    owner: SecretOwner | null;
    /** 当前通过通用绑定引用此密钥的资源。 */
    usages: SecretUsage[];
    createdAt: string;
    updatedAt: string;
}

export interface SecretOwner { type: string; id: string; }
/** 选择已有密钥：`分组/键名`。 */
export type SecretRefSelection = { ref: string };
/** 输入新值：必须人工命名（分组 + 键名），可选显示名。 */
export type SecretValueSelection = { value: string; group: string; key: string; label?: string; autoName?: boolean };
export type SecretSelection = SecretRefSelection | SecretValueSelection;
export interface SecretUsage { ownerType: string; ownerId: string; ownerName?: string | null; field: string; env: string; }
export interface SecretBindingOption { ref: string; groupName: string; keyName: string; label: string | null; version: number }
export interface SecretBindingView extends SecretUsage {
    bindingId: string;
    ref: string;
    groupName: string;
    keyName: string;
    label: string | null;
    version: number | null;
    owner: SecretOwner | null;
    /** 绑定行最近更新时间；用于"配置是否已变"的比较，不含密钥版本。 */
    updatedAt: string;
}
export interface SecretBindingScope { groups?: string[] }

@Injectable()
export class SecretsService {
    private cipher?: AuthSecretCipher;

    constructor(
        @InjectRepository(SecretGroupEntity)
        private readonly groups: Repository<SecretGroupEntity>,
        @InjectRepository(SecretEntity)
        private readonly secrets: Repository<SecretEntity>,
        @InjectRepository(SecretValueEntity)
        private readonly values: Repository<SecretValueEntity>,
        @InjectRepository(SecretEnvironmentEntity)
        private readonly environments: Repository<SecretEnvironmentEntity>,
        @InjectRepository(SecretBindingEntity)
        private readonly bindings: Repository<SecretBindingEntity>,
        private readonly operationLogs: OperationLogService,
        private readonly permService: PermService,
    ) {}

    private getCipher(): AuthSecretCipher {
        if (!this.cipher) this.cipher = new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY));
        return this.cipher;
    }

    /** 能力码判定:经统一守卫 + 通配匹配,不手写 includes。 */
    private async assertPerm(actor: SecretActor, code: string): Promise<void> {
        const held = await this.permService.findUserPermissionCodes(actor.id, actor.type as never);
        if (!held.some((h) => matches(h, code))) throw new ForbiddenException("PERMISSION_DENIED");
    }

    private async log(actor: SecretActor | null, action: string, target: string, extra?: Record<string, unknown>, failed?: string) {
        await this.operationLogs.createLog({
            module: "secrets",
            action,
            description: `Secrets ${action}`,
            userId: actor ? String(actor.id) : "system",
            afterData: { target, ...extra },
            status: failed ? "failed" : "success",
            ...(failed ? { errorMessage: failed } : {}),
        });
    }

    async listEnvironments(actor: SecretActor) {
        await this.assertPerm(actor, "platform:secrets:read");
        const [configured, valueEnvs] = await Promise.all([
            this.environments.find(),
            this.values.createQueryBuilder("v").select("v.env", "env").distinct(true).getRawMany<{ env: string }>(),
        ]);
        const used = new Set(valueEnvs.map(row => row.env));
        const labels = new Map(configured.map(row => [row.name, row.label]));
        // Internal deployment writes use manifest environment names, even when nobody has registered them in the UI.
        const names = [...new Set([...used, ...labels.keys()])].filter(name => name !== DEFAULT_ENVIRONMENT).sort();
        return [DEFAULT_ENVIRONMENT, ...names].map(name => ({ name, label: labels.get(name) ?? null, inUse: used.has(name) }));
    }

    private validEnvironmentName(name: string) {
        if (!SECRET_ENV_PATTERN.test(name)) throw new BadRequestException("INVALID_ENV_NAME");
    }

    private async environmentExists(name: string, configured: Repository<SecretEnvironmentEntity>, values: Repository<SecretValueEntity>) {
        return name === DEFAULT_ENVIRONMENT || !!(await configured.findOne(name)) || (await values.count({ env: name })) > 0;
    }

    async createEnvironment(actor: SecretActor, name: string, label?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.validEnvironmentName(name);
        if (await this.environmentExists(name, this.environments, this.values)) throw new ConflictException("ENVIRONMENT_EXISTS");
        try {
            await this.environments.insert({ name, label: label?.trim() || null });
        } catch (error) {
            const code = error?.driverError?.code ?? error?.code;
            if (["SQLITE_CONSTRAINT_PRIMARYKEY", "SQLITE_CONSTRAINT_UNIQUE", "ER_DUP_ENTRY"].includes(code))
                throw new ConflictException("ENVIRONMENT_EXISTS");
            throw error;
        }
        await this.log(actor, "create-environment", name);
    }

    async updateEnvironment(actor: SecretActor, name: string, label?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.validEnvironmentName(name);
        if (!(await this.environmentExists(name, this.environments, this.values))) throw new NotFoundException("ENVIRONMENT_NOT_FOUND");
        await this.environments.upsert({ name, label: label?.trim() || null }, ["name"]);
        await this.log(actor, "update-environment", name);
    }

    async deleteEnvironment(actor: SecretActor, name: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.validEnvironmentName(name);
        if (name === DEFAULT_ENVIRONMENT) throw new ConflictException("DEFAULT_ENVIRONMENT_REQUIRED");
        await this.environments.manager.transaction(async manager => {
            if (await manager.getRepository(SecretValueEntity).count({ env: name }))
                throw new ConflictException("ENVIRONMENT_IN_USE");
            const result = await manager.getRepository(SecretEnvironmentEntity).delete(name);
            if (!result.affected) throw new NotFoundException("ENVIRONMENT_NOT_FOUND");
        });
        await this.log(actor, "delete-environment", name);
    }

    // ── 分组 CRUD ────────────────────────────────────────────────

    async listGroups(actor: SecretActor) {
        await this.assertPerm(actor, "platform:secrets:read");
        const rows = await this.groups.find({ order: { name: "ASC" } });
        return rows.filter(group => !APPLICATION_GROUP.test(group.name)).map((g) => ({ groupId: g.groupId, name: g.name, description: g.description, createdAt: g.createdAt }));
    }

    async createGroup(actor: SecretActor, name: string, description?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.assertGroupAccess(name);
        if (!SECRET_GROUP_PATTERN.test(name)) throw new BadRequestException("INVALID_GROUP_NAME");
        const existing = await this.groups.findOne({ where: { name } });
        if (existing) throw new ConflictException("GROUP_EXISTS");
        const group = await this.groups.save(this.groups.create({ name, description: description ?? null, createdBy: String(actor.id) }));
        await this.log(actor, "create-group", name);
        return group;
    }

    async deleteGroup(actor: SecretActor, name: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.assertGroupAccess(name);
        const group = await this.groups.findOne({ where: { name } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const manager = this.groups.manager;
        await manager.transaction(async (m: EntityManager) => {
            const secrets = await m.getRepository(SecretEntity).find({ where: { groupId: group.groupId } });
            const ids = secrets.map((item) => item.secretId);
            await this.assertNotBound({ group: name }, m);
            if (ids.length) {
                await m.getRepository(SecretValueEntity).createQueryBuilder().delete().where("secret_id IN (:...ids)", { ids }).execute();
                await m.getRepository(SecretEntity).delete(ids);
            }
            await m.getRepository(SecretGroupEntity).delete(group.groupId);
        });
        await this.log(actor, "delete-group", name, { cascade: true });
    }

    // ── 键 CRUD ────────────────────────────────────────────────

    async listSecrets(actor: SecretActor, groupName: string) {
        await this.assertPerm(actor, "platform:secrets:read");
        this.assertGroupAccess(groupName);
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const secrets = await this.secrets.find({ where: { groupId: group.groupId }, order: { keyName: "ASC" } });
        return this.withUsages(await Promise.all(secrets.map((s) => this.toMetadata(s, group.name))));
    }

    async createSecret(actor: SecretActor, groupName: string, keyName: string, note?: string, label?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        this.assertGroupAccess(groupName);
        if (!SECRET_KEY_PATTERN.test(keyName)) throw new BadRequestException("INVALID_KEY_NAME");
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const existing = await this.secrets.findOne({ where: { groupId: group.groupId, keyName } });
        if (existing) throw new ConflictException("SECRET_EXISTS");
        const secret = await this.secrets.save(this.secrets.create({ groupId: group.groupId, keyName, label: cleanLabel(label), note: note ?? null, createdBy: String(actor.id) }));
        await this.log(actor, "create-secret", `${groupName}/${keyName}`);
        return (await this.withUsages([await this.toMetadata(secret, groupName)]))[0];
    }

    async deleteSecret(actor: SecretActor, groupName: string, keyName: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        const secret = await this.findSecret(groupName, keyName);
        const manager = this.secrets.manager;
        await manager.transaction(async (m: EntityManager) => {
            await this.assertNotBound({ group: groupName, key: keyName }, m);
            await m.getRepository(SecretValueEntity).delete({ secretId: secret.secretId });
            await m.getRepository(SecretEntity).delete(secret.secretId);
        });
        await this.log(actor, "delete-secret", `${groupName}/${keyName}`);
    }

    // ── 值版本 ────────────────────────────────────────────────

    /** write-only 写入:追加新版本并激活,历史版本保留。 */
    async writeValue(actor: SecretActor, groupName: string, keyName: string, env: string, value: string, rotate = false) {
        await this.assertPerm(actor, rotate ? "platform:secrets:rotate" : "platform:secrets:write");
        if (!SECRET_ENV_PATTERN.test(env)) throw new BadRequestException("INVALID_ENV_NAME");
        if (typeof value !== "string" || !value.length || value.length > 8192 || /[\0]/.test(value)) throw new BadRequestException("INVALID_SECRET_VALUE");
        const secret = await this.findSecret(groupName, keyName);
        const cipher = this.getCipher();
        const encrypted = cipher.encrypt({ [keyName]: value });
        const manager = this.values.manager;
        const version = await manager.transaction(async (m: EntityManager) => {
            const repo = m.getRepository(SecretValueEntity);
            if (!(await this.environmentExists(env, m.getRepository(SecretEnvironmentEntity), repo)))
                throw new NotFoundException("ENVIRONMENT_NOT_FOUND");
            const active = await repo.findOne({ where: { secretId: secret.secretId, env, isActive: true } });
            if (active) {
                active.isActive = false;
                await repo.save(active);
            }
            const next = await repo.save(repo.create({
                secretId: secret.secretId,
                env,
                version: active ? active.version + 1 : 1,
                encryptedPayload: encrypted.encryptedPayload,
                iv: encrypted.iv,
                authTag: encrypted.authTag,
                keyVersion: 1,
                isActive: true,
                createdBy: String(actor.id),
            }));
            return next.version;
        });
        await this.log(actor, rotate ? "rotate-value" : "write-value", `${groupName}/${keyName}`, { env, version });
        return { version };
    }

    /** 清单只露元数据:环境值状态与最近写入时间,不含明文。 */
    async secretMetadata(actor: SecretActor, groupName: string, keyName: string) {
        await this.assertPerm(actor, "platform:secrets:read");
        const secret = await this.findSecret(groupName, keyName);
        return (await this.withUsages([await this.toMetadata(secret, groupName)]))[0];
    }

    // ── 内部解析 SPI ────────────────────────────────────────────

    /**
     * 服务端内部解析:`resolve("group/KEY", env)` → 明文。
     * 仅站内消费方(部署注入)调用,不经任何 HTTP 路由;每次成功/失败解析均审计(不记值)。
     */
    async resolve(ref: string, env: string, caller: string): Promise<string> {
        const [groupName, keyName] = ref.split("/");
        if (!groupName || !keyName) {
            await this.log(null, "resolve", ref, { caller, env }, "INVALID_REF");
            throw new BadRequestException("INVALID_REF");
        }
        this.assertGroupAccess(groupName, caller);
        const secret = await this.secrets
            .createQueryBuilder("s")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id AND g.name = :groupName", { groupName })
            .where("s.key_name = :keyName", { keyName })
            .getOne();
        if (!secret) {
            await this.log(null, "resolve", ref, { caller, env }, "SECRET_NOT_FOUND");
            throw new NotFoundException("SECRET_NOT_FOUND");
        }
        this.assertOwnedBy(secret, caller);
        return this.resolveValue(secret, ref, env, caller);
    }

    /** A versioned read identifies the same encrypted row that supplied the value. */
    async internalActiveValue(ref: string, env: string, caller: string, manager: EntityManager = this.values.manager) {
        const [groupName, keyName] = ref.split("/");
        this.assertGroupAccess(groupName, caller);
        const secret = await manager.getRepository(SecretEntity).createQueryBuilder("s")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id AND g.name = :groupName", { groupName })
            .where("s.key_name = :keyName", { keyName }).getOne();
        if (!secret) return null;
        if (APPLICATION_GROUP.test(groupName) && !secret.ownerType) return null;
        this.assertOwnedBy(secret, caller);
        return manager.getRepository(SecretValueEntity).findOne({ secretId: secret.secretId, env, isActive: true });
    }

    async readVersionedInternal(ref: string, env: string, caller: string) {
        const active = await this.internalActiveValue(ref, env, caller);
        if (!active) return null;
        const payload = this.getCipher().decrypt({ encryptedPayload: active.encryptedPayload, iv: active.iv, authTag: active.authTag });
        return { value: payload[ref.split("/")[1]], revision: String(active.valueId) };
    }

    /**
     * 服务端内部写入:与 resolve 对偶的 SPI,仅站内消费方(Target 凭据写入/
     * 轮换)调用,不经任何 HTTP 路由。分组/键不存在时自动建立(write-only
     * 语义:只添不读);每次写入审计(不记值)。HTTP 面的写入仍走 writeValue。
     */
    async writeInternal(ref: string, env: string, value: string, caller: string, transaction?: EntityManager, owner?: SecretOwner): Promise<{ version: number }> {
        const [groupName, keyName] = ref.split("/");
        if (!groupName || !keyName || !SECRET_GROUP_PATTERN.test(groupName) || !SECRET_KEY_PATTERN.test(keyName)) {
            await this.log(null, "write-internal", ref, { caller, env }, "INVALID_REF");
            throw new BadRequestException("INVALID_REF");
        }
        this.assertGroupAccess(groupName, caller);
        const application = APPLICATION_GROUP.test(groupName);
        if (!(application ? /^[a-z0-9][a-z0-9-]{0,63}$/ : SECRET_ENV_PATTERN).test(env)) throw new BadRequestException("INVALID_ENV_NAME");
        if (typeof value !== "string" || !value.length || value.length > 8192 || /[\0]/.test(value)) {
            await this.log(null, "write-internal", ref, { caller, env }, "INVALID_SECRET_VALUE");
            throw new BadRequestException("INVALID_SECRET_VALUE");
        }
        const write = async (m: EntityManager) => {
            const groupRepo = m.getRepository(SecretGroupEntity);
            const secretRepo = m.getRepository(SecretEntity);
            let group = await groupRepo.findOne({ where: { name: groupName } });
            if (application && group && group.createdBy !== caller) throw new ConflictException("APPLICATION_SECRET_LOCATION_CONFLICT");
            if (!group) group = await groupRepo.save(groupRepo.create({
                name: groupName, description: "auto-created by platform SPI", createdBy: application ? caller : null,
            }));
            let secret = await secretRepo.findOne({ where: { groupId: group.groupId, keyName } });
            if (application && (owner?.type !== "application-env" || ownerCaller(owner) !== caller
                || (secret && (!secret.ownerType || secret.ownerId !== owner.id || secret.ownerType !== owner.type))))
                throw new ConflictException("APPLICATION_SECRET_LOCATION_CONFLICT");
            if (!secret) {
                secret = await secretRepo.save(secretRepo.create({
                    groupId: group.groupId, keyName, note: "auto-created by platform SPI",
                    ownerType: owner?.type ?? null, ownerId: owner?.id ?? null,
                }));
            } else if (owner) {
                // 资源专用写入：已归属其他资源的键不可被接管；共享键在首次专用写入时被认领。
                if (secret.ownerType && (secret.ownerType !== owner.type || secret.ownerId !== owner.id)) {
                    await this.log(null, "write-internal", ref, { caller, env }, "SECRET_OWNED_BY_OTHER");
                    throw new ForbiddenException("SECRET_OWNED_BY_OTHER");
                }
                if (!secret.ownerType) {
                    secret.ownerType = owner.type;
                    secret.ownerId = owner.id;
                    secret = await secretRepo.save(secret);
                }
            }
            // 无归属参数的内部写入（部署 SPI 等）只能落到共享键或自己的键；资源专用键只接受其归属资源的调用方。
            if (secret.ownerType && (!owner || owner.type !== secret.ownerType || owner.id !== secret.ownerId) && caller !== ownerCaller({ type: secret.ownerType, id: secret.ownerId })) {
                await this.log(null, "write-internal", ref, { caller, env }, "SECRET_OWNED_BY_OTHER");
                throw new ForbiddenException("SECRET_OWNED_BY_OTHER");
            }
            const encrypted = this.getCipher().encrypt({ [keyName]: value });
            const repo = m.getRepository(SecretValueEntity);
            const active = await repo.findOne({ where: { secretId: secret.secretId, env, isActive: true } });
            if (active) {
                active.isActive = false;
                await repo.save(active);
            }
            const next = await repo.save(repo.create({
                secretId: secret.secretId,
                env,
                version: active ? active.version + 1 : 1,
                encryptedPayload: encrypted.encryptedPayload,
                iv: encrypted.iv,
                authTag: encrypted.authTag,
                keyVersion: 1,
                isActive: true,
                createdBy: caller,
            }));
            return next.version;
        };
        // 加入外部事务:分组首次并发创建冲突时该事务已中止,不能在此重试;抛出可识别错误,由调用方回滚后在外层决定是否重试。
        // 其余 unique(键/版本/主键/数据完整性)不是可重试冲突,原样传播,不得被包装掩盖。
        // 自开事务:只含数据库读写、无外部副作用,分组冲突回滚后重新读取已存在的组即可安全推进,做有界重试。
        const version = transaction
            ? await write(transaction).catch(error => { throw this.toWriteConflict(ref, error); })
            : await this.withWriteRetry(ref, write);
        // A caller joining its transaction audits the aggregate operation after commit.
        if (!transaction) await this.log(null, "write-internal", ref, { caller, env, version });
        return { version };
    }

    private async withWriteRetry(ref: string, write: (manager: EntityManager) => Promise<number>): Promise<number> {
        let lastConflict: unknown;
        for (let attempt = 1; attempt <= WRITE_INTERNAL_MAX_ATTEMPTS; attempt += 1) {
            try {
                return await this.values.manager.transaction(write);
            } catch (error) {
                // 只重试分组首次并发创建;其余错误(含其他 unique)立即原样抛出,不重放。
                if (!isSecretGroupNameConflict(error)) throw error;
                lastConflict = error;
            }
        }
        throw this.toWriteConflict(ref, lastConflict);
    }

    private toWriteConflict(ref: string, error: unknown): unknown {
        return isSecretGroupNameConflict(error) ? new SecretWriteConflictError(ref, error) : error;
    }

    // ── 内部 ──────────────────────────────────────────────────

    private async findSecret(groupName: string, keyName: string) {
        this.assertGroupAccess(groupName);
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const secret = await this.secrets.findOne({ where: { groupId: group.groupId, keyName } });
        if (!secret) throw new NotFoundException("SECRET_NOT_FOUND");
        return secret;
    }

    private assertGroupAccess(groupName: string, caller?: string) {
        if (!SECRET_GROUP_PATTERN.test(groupName)) throw new BadRequestException("INVALID_GROUP_NAME");
        const app = APPLICATION_GROUP.exec(groupName);
        if (app && caller !== `application-env:${app[1]}`) throw new ForbiddenException("SECRET_GROUP_RESTRICTED");
    }

    /** 资源专用密钥只能由其归属资源按 `分组/键` 解析；通用绑定解析另有入口。 */
    private assertOwnedBy(secret: SecretEntity, caller: string) {
        if (secret.ownerType && caller !== ownerCaller({ type: secret.ownerType, id: secret.ownerId! })) {
            throw new ForbiddenException("SECRET_OWNED_BY_OTHER");
        }
    }

    private async resolveValue(secret: SecretEntity, ref: string, env: string, caller: string): Promise<string> {
        const active = await this.values.findOne({ where: { secretId: secret.secretId, env, isActive: true } });
        if (!active) {
            await this.log(null, "resolve", ref, { caller, env }, "SECRET_ENV_VALUE_MISSING");
            throw new NotFoundException("SECRET_ENV_VALUE_MISSING");
        }
        const cipher = this.getCipher();
        const payload = cipher.decrypt({ encryptedPayload: active.encryptedPayload, iv: active.iv, authTag: active.authTag });
        await this.log(null, "resolve", ref, { caller, env });
        return payload[secret.keyName];
    }

    private async toMetadata(secret: SecretEntity, groupName: string): Promise<SecretMetadata> {
        const values = await this.values.find({ where: { secretId: secret.secretId }, order: { createdAt: "DESC" } });
        const byEnv = new Map<string, { env: string; version: number; updatedAt: string }>();
        for (const v of values) {
            if (v.isActive) byEnv.set(v.env, { env: v.env, version: v.version, updatedAt: v.createdAt.toISOString() });
        }
        return {
            ref: `${groupName}/${secret.keyName}`,
            groupName,
            keyName: secret.keyName,
            label: secret.label,
            note: secret.note,
            envs: [...byEnv.values()],
            owner: secret.ownerType ? { type: secret.ownerType, id: secret.ownerId! } : null,
            usages: [],
            createdAt: secret.createdAt.toISOString(),
            updatedAt: secret.updatedAt.toISOString(),
        };
    }

    private async withUsages<T extends { groupName: string; keyName: string; usages: SecretUsage[] }>(items: T[]): Promise<T[]> {
        if (!items.length) return items;
        const rows = await this.bindings.find({ where: items.map(item => ({ groupName: item.groupName, keyName: item.keyName })) });
        const names = await this.ownerNames(rows);
        for (const item of items) item.usages = rows.filter(row => row.groupName === item.groupName && row.keyName === item.keyName)
            .map(row => ({ ownerType: row.ownerType, ownerId: row.ownerId, ownerName: names.get(`${row.ownerType}:${row.ownerId}`) ?? null, field: row.field, env: row.env }));
        return items;
    }

    /** 使用方展示名：目前消息中心连接可读；未知资源回退为 null，后台只展示类型与字段。 */
    private async ownerNames(rows: Array<Pick<SecretBindingEntity, "ownerType" | "ownerId">>): Promise<Map<string, string>> {
        const result = new Map<string, string>();
        const connectionIds = [...new Set(rows.filter(row => row.ownerType === "message-connection").map(row => row.ownerId))];
        if (!connectionIds.length) return result;
        try {
            const placeholders = connectionIds.map((_, index) => this.bindings.manager.connection.options.type === "postgres" ? `$${index + 1}` : "?").join(",");
            const found = await this.bindings.manager.query(
                `SELECT id, name FROM op_msg_connection WHERE id IN (${placeholders})`, connectionIds,
            ) as Array<{ id: string; name: string }>;
            for (const row of found) result.set(`message-connection:${row.id}`, row.name);
        } catch { /* 该资源表不存在时不影响密钥清单读取。 */ }
        return result;
    }

    // ── 通用绑定（secret-field-bindings）──────────────────────────

    private assertOwner(owner: SecretOwner, field: string, env: string) {
        if (!owner || !OWNER_TYPE_PATTERN.test(owner.type) || !OWNER_ID_PATTERN.test(owner.id)) throw new BadRequestException("INVALID_SECRET_OWNER");
        if (!SECRET_FIELD_PATTERN.test(field)) throw new BadRequestException("INVALID_SECRET_FIELD");
        this.validEnvironmentName(env);
    }

    /** 绑定权限 + 资源自身配置权限，二者缺一不可；资源模块在自己的事务前可先调用它。 */
    async assertCanBind(actor: SecretActor, owner: SecretOwner) {
        await this.assertBindAccess(actor, owner);
    }

    private async assertBindAccess(actor: SecretActor, owner: SecretOwner) {
        const resourcePerm = OWNER_PERMISSIONS[owner?.type];
        if (!resourcePerm) throw new ForbiddenException("SECRET_OWNER_UNSUPPORTED");
        const held = await this.permService.findUserPermissionCodes(actor.id, actor.type as never);
        const missing = ["platform:secrets:bind", resourcePerm].filter(code => !held.some(h => matches(h, code)));
        if (missing.length) throw new ForbiddenException("PERMISSION_DENIED");
    }

    private async bindingRows(owner: SecretOwner, env?: string): Promise<SecretBindingEntity[]> {
        return this.bindings.find({ where: { ownerType: owner.type, ownerId: owner.id, ...(env ? { env } : {}) }, order: { env: "ASC", field: "ASC" } });
    }

    /** 以 `分组/键名` 读取密钥元数据（显示名、归属、各环境生效版本）。 */
    private async secretSummaries(refs: Array<{ groupName: string; keyName: string }>) {
        if (!refs.length) return new Map<string, { keyName: string; label: string | null; ownerType: string | null; ownerId: string | null; groupName: string }>();
        const rows = await this.secrets.createQueryBuilder("s")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id")
            .where(refConditions(refs, "g", "s"), refParameters(refs))
            .select("s.key_name", "keyName").addSelect("s.label", "label").addSelect("s.owner_type", "ownerType").addSelect("s.owner_id", "ownerId").addSelect("g.name", "groupName")
            .getRawMany<{ keyName: string; label: string | null; ownerType: string | null; ownerId: string | null; groupName: string }>();
        return new Map(rows.map(row => [`${row.groupName}/${row.keyName}`, row]));
    }

    private async activeVersions(refs: Array<{ groupName: string; keyName: string }>) {
        const versions = new Map<string, number>();
        if (!refs.length) return versions;
        const rows = await this.values.createQueryBuilder("v")
            .innerJoin(SecretEntity, "s", "s.secret_id = v.secret_id")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id")
            .select("g.name", "groupName").addSelect("s.key_name", "keyName").addSelect("v.env", "env").addSelect("MAX(v.version)", "version")
            .where("v.is_active = :active", { active: true })
            .andWhere(refConditions(refs, "g", "s"), refParameters(refs))
            .groupBy("g.name").addGroupBy("s.key_name").addGroupBy("v.env")
            .getRawMany<{ groupName: string; keyName: string; env: string; version: number }>();
        for (const row of rows) versions.set(`${row.groupName}/${row.keyName}:${row.env}`, Number(row.version));
        return versions;
    }

    private async toBindingViews(rows: SecretBindingEntity[]): Promise<SecretBindingView[]> {
        if (!rows.length) return [];
        const refs = rows.map(row => ({ groupName: row.groupName, keyName: row.keyName }));
        const summaries = await this.secretSummaries(refs);
        const versions = await this.activeVersions(refs);
        const ownerNames = await this.ownerNames(rows);
        return rows.map(row => {
            const ref = `${row.groupName}/${row.keyName}`;
            const secret = summaries.get(ref);
            return {
                ownerType: row.ownerType, ownerId: row.ownerId, field: row.field, env: row.env,
                bindingId: String(row.bindingId), updatedAt: new Date(row.updatedAt).toISOString(),
                ref, groupName: row.groupName, keyName: row.keyName,
                label: secret?.label ?? null,
                version: versions.get(`${ref}:${row.env}`) ?? null,
                owner: secret?.ownerType ? { type: secret.ownerType, id: secret.ownerId! } : null,
                ownerName: ownerNames.get(`${row.ownerType}:${row.ownerId}`) ?? null,
            };
        });
    }

    /** 当前环境可绑定的密钥：共享密钥 + 本资源专用密钥，且该环境有生效值；只返回元数据。 */
    async optionsFor(actor: SecretActor, owner: SecretOwner, env: string, scope: SecretBindingScope = {}): Promise<SecretBindingOption[]> {
        await this.assertBindAccess(actor, owner);
        return this.optionsForInternal(owner, env, scope);
    }

    private async optionsForInternal(owner: SecretOwner, env: string, scope: SecretBindingScope): Promise<SecretBindingOption[]> {
        if (!owner || !OWNER_TYPE_PATTERN.test(owner.type) || !OWNER_ID_PATTERN.test(owner.id)) throw new BadRequestException("INVALID_SECRET_OWNER");
        this.validEnvironmentName(env);
        if (!(await this.environmentExists(env, this.environments, this.values))) throw new NotFoundException("ENVIRONMENT_NOT_FOUND");
        const qb = this.secrets.createQueryBuilder("s")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id")
            .innerJoin(SecretValueEntity, "v", "v.secret_id = s.secret_id AND v.env = :env AND v.is_active = :active", { env, active: true })
            .where("(s.owner_type IS NULL OR (s.owner_type = :ownerType AND s.owner_id = :ownerId))", { ownerType: owner.type, ownerId: owner.id });
        if (scope.groups?.length) qb.andWhere("g.name IN (:...groups)", { groups: scope.groups });
        const rows = await qb.select("g.name", "groupName").addSelect("s.key_name", "keyName").addSelect("s.label", "label").addSelect("v.version", "version")
            .orderBy("g.name", "ASC").addOrderBy("s.key_name", "ASC")
            .getRawMany<{ groupName: string; keyName: string; label: string | null; version: number }>();
        return rows.map(row => ({ ref: `${row.groupName}/${row.keyName}`, groupName: row.groupName, keyName: row.keyName, label: row.label ?? null, version: Number(row.version) }));
    }

    /** 绑定：选择已有密钥（`分组/键名`），或输入新值并人工命名。同一事务内替换原绑定。 */
    async bind(actor: SecretActor, owner: SecretOwner, field: string, env: string, selection: SecretSelection, scope: SecretBindingScope = {}): Promise<SecretBindingView> {
        await this.assertBindAccess(actor, owner);
        this.assertOwner(owner, field, env);
        const row = await this.persistBinding(owner, field, env, selection, scope, String(actor.id));
        await this.log(actor, "bind", `${owner.type}:${owner.id}/${field}`, { env, ref: `${row.groupName}/${row.keyName}` });
        return (await this.toBindingViews([row]))[0];
    }

    /** 模块内部绑定：资源模块已完成自身授权，这里只校验形态并落库（审计记录模块与操作者）。 */
    async bindInternal(owner: SecretOwner, field: string, env: string, selection: SecretSelection, scope: SecretBindingScope = {}, actor?: SecretActor, manager?: EntityManager): Promise<SecretBindingView> {
        this.assertOwner(owner, field, env);
        const row = await this.persistBinding(owner, field, env, selection, scope, actor ? String(actor.id) : "system", manager);
        await this.log(actor ?? null, "bind", `${owner.type}:${owner.id}/${field}`, { env, ref: `${row.groupName}/${row.keyName}`, internal: true });
        return (await this.toBindingViews([row]))[0];
    }

    private async persistBinding(owner: SecretOwner, field: string, env: string, selection: SecretSelection, scope: SecretBindingScope, createdBy: string, outer?: EntityManager): Promise<SecretBindingEntity> {
        const write = async (m: EntityManager): Promise<SecretBindingEntity> => {
            let groupName: string, keyName: string;
            if ("ref" in selection) {
                const ref = parseSecretRef(selection.ref);
                const allowed = await this.optionsForInternal(owner, env, scope);
                if (!allowed.some(option => option.ref === ref)) throw new BadRequestException("SECRET_REFERENCE_UNAVAILABLE");
                ({ groupName, keyName } = { groupName: ref.split("/")[0], keyName: ref.split("/")[1] });
            } else {
                if (!SECRET_GROUP_PATTERN.test(selection.group)) throw new BadRequestException("INVALID_GROUP_NAME");
                if (!SECRET_KEY_PATTERN.test(selection.key)) throw new BadRequestException("INVALID_KEY_NAME");
                const namedTarget = { group: selection.group, key: selection.key, label: selection.label, autoName: selection.autoName };
                await this.writeNamedValue(m, namedTarget, env, selection.value, owner, createdBy);
                groupName = namedTarget.group; keyName = namedTarget.key;
            }
            const repo = m.getRepository(SecretBindingEntity);
            const existing = await repo.findOne({ where: { ownerType: owner.type, ownerId: owner.id, field, env } });
            return existing
                ? await repo.save(repo.create({ ...existing, groupName, keyName, createdBy }))
                : await repo.save(repo.create({ ownerType: owner.type, ownerId: owner.id, field, env, groupName, keyName, createdBy }));
        };
        // A module may join its own transaction so a revision bump and the binding commit or roll back together.
        return outer ? write(outer) : this.bindings.manager.transaction(write);
    }

    /**
     * 人工命名的新值：在指定分组下新建键（归属资源）或为该资源自己的键追加版本。
     * 已存在的共享键或他人专用键不可被覆盖，返回 SECRET_KEY_EXISTS 且不写入值版本。
     */
    private async writeNamedValue(m: EntityManager, target: { group: string; key: string; label?: string; autoName?: boolean }, env: string, value: string, owner: SecretOwner, createdBy: string) {
        this.assertGroupAccess(target.group);
        if (!SECRET_KEY_PATTERN.test(target.key)) throw new BadRequestException("INVALID_KEY_NAME");
        this.assertValue(value);
        if (!(await this.environmentExists(env, m.getRepository(SecretEnvironmentEntity), m.getRepository(SecretValueEntity)))) throw new NotFoundException("ENVIRONMENT_NOT_FOUND");
        const groupRepo = m.getRepository(SecretGroupEntity);
        const secretRepo = m.getRepository(SecretEntity);
        const group = await groupRepo.findOne({ where: { name: target.group } }) ?? await groupRepo.save(groupRepo.create({ name: target.group, description: "auto-created by platform SPI" }));
        let secret = await secretRepo.findOne({ where: { groupId: group.groupId, keyName: target.key } });
        if (secret && (!secret.ownerType || secret.ownerType !== owner.type || secret.ownerId !== owner.id)) {
            // 内部模块给出的建议名可自动避让；人工指定的键名必须明确处理冲突，不能静默接管。
            if (target.autoName) {
                const available = await this.availableNamedKey(secretRepo, group.groupId, target.key);
                target.key = available;
                secret = undefined;
            } else {
                await this.log(null, "bind", `${target.group}/${target.key}`, { env }, "SECRET_KEY_EXISTS");
                throw new ConflictException({ code: "SECRET_KEY_EXISTS", message: "SECRET_KEY_EXISTS", ref: `${target.group}/${target.key}` });
            }
        }
        if (!secret) {
            secret = await secretRepo.save(secretRepo.create({
                groupId: group.groupId, keyName: target.key, label: cleanLabel(target.label), note: "auto-created by platform SPI",
                ownerType: owner.type, ownerId: owner.id, createdBy,
            }));
        } else if (target.label !== undefined && secret.label !== cleanLabel(target.label)) {
            secret.label = cleanLabel(target.label);
            secret = await secretRepo.save(secret);
        }
        await this.appendValueVersion(m.getRepository(SecretValueEntity), secret, env, value, createdBy);
    }

    private async availableNamedKey(repo: Repository<SecretEntity>, groupId: string, base: string): Promise<string> {
        for (let index = 2; index < 100; index++) {
            const key = `${base}_${index}`;
            if (!(await repo.findOne({ where: { groupId, keyName: key } }))) return key;
        }
        throw new ConflictException({ code: "SECRET_KEY_EXISTS", message: "SECRET_KEY_EXISTS", ref: base });
    }

    private async appendValueVersion(repo: Repository<SecretValueEntity>, secret: SecretEntity, env: string, value: string, createdBy: string): Promise<number> {
        const encrypted = this.getCipher().encrypt({ [secret.keyName]: value });
        const active = await repo.findOne({ where: { secretId: secret.secretId, env, isActive: true } });
        if (active) { active.isActive = false; await repo.save(active); }
        const next = await repo.save(repo.create({
            secretId: secret.secretId, env, version: active ? active.version + 1 : 1,
            encryptedPayload: encrypted.encryptedPayload, iv: encrypted.iv, authTag: encrypted.authTag, keyVersion: 1, isActive: true, createdBy,
        }));
        return next.version;
    }

    async unbind(actor: SecretActor, owner: SecretOwner, field: string, env: string): Promise<void> {
        await this.assertBindAccess(actor, owner);
        this.assertOwner(owner, field, env);
        await this.bindings.delete({ ownerType: owner.type, ownerId: owner.id, field, env });
        await this.log(actor, "unbind", `${owner.type}:${owner.id}/${field}`, { env });
    }

    /** 某资源的全部绑定（元数据），供后台字段回显；需绑定权限与资源配置权限。 */
    async listBindings(actor: SecretActor, owner: SecretOwner, env?: string): Promise<SecretBindingView[]> {
        await this.assertBindAccess(actor, owner);
        if (!owner || !OWNER_TYPE_PATTERN.test(owner.type) || !OWNER_ID_PATTERN.test(owner.id)) throw new BadRequestException("INVALID_SECRET_OWNER");
        if (env !== undefined) this.validEnvironmentName(env);
        return this.toBindingViews(await this.bindingRows(owner, env));
    }

    /** 资源的绑定清单（元数据），供资源模块判断"是否已配置"；不要求权限，模块自行决定何时暴露。 */
    async internalBindings(owner: SecretOwner, env?: string): Promise<SecretBindingView[]> {
        if (!owner || !OWNER_TYPE_PATTERN.test(owner.type) || !OWNER_ID_PATTERN.test(owner.id)) throw new BadRequestException("INVALID_SECRET_OWNER");
        return this.toBindingViews(await this.bindingRows(owner, env));
    }

    /**
     * 按绑定关系解析明文，仅资源自身的内部调用方可使用；返回脱敏包装。
     * 无绑定、密钥在该环境无值或归属不符均以稳定错误码失败，且审计不记值。
     */
    async resolveBinding(owner: SecretOwner, field: string, env: string, caller: string): Promise<SensitiveString> {
        this.assertOwner(owner, field, env);
        const target = `${owner.type}:${owner.id}/${field}`;
        if (caller !== ownerCaller(owner)) {
            await this.log(null, "resolve-binding", target, { caller, env }, "PERMISSION_DENIED");
            throw new ForbiddenException("PERMISSION_DENIED");
        }
        const row = await this.bindings.findOne({ where: { ownerType: owner.type, ownerId: owner.id, field, env } });
        if (!row) {
            await this.log(null, "resolve-binding", target, { caller, env }, "SECRET_BINDING_NOT_FOUND");
            throw new NotFoundException("SECRET_BINDING_NOT_FOUND");
        }
        const secret = await this.findSecret(row.groupName, row.keyName).catch(() => null);
        if (!secret) {
            await this.log(null, "resolve-binding", target, { caller, env }, "SECRET_NOT_FOUND");
            throw new NotFoundException("SECRET_NOT_FOUND");
        }
        if (secret.ownerType && (secret.ownerType !== owner.type || secret.ownerId !== owner.id)) {
            await this.log(null, "resolve-binding", target, { caller, env }, "SECRET_OWNED_BY_OTHER");
            throw new ForbiddenException("SECRET_OWNED_BY_OTHER");
        }
        return new SensitiveString(await this.resolveValue(secret, `${row.groupName}/${row.keyName}`, env, caller));
    }

    /** 校验并解析一个候选选择而不保存：新值直接返回，引用必须是该资源可绑定的密钥。 */
    async resolveSelection(owner: SecretOwner, field: string, env: string, selection: SecretSelection, scope: SecretBindingScope = {}): Promise<SensitiveString> {
        this.assertOwner(owner, field, env);
        if ("value" in selection) {
            if (!SECRET_GROUP_PATTERN.test(selection.group)) throw new BadRequestException("INVALID_GROUP_NAME");
            if (!SECRET_KEY_PATTERN.test(selection.key)) throw new BadRequestException("INVALID_KEY_NAME");
            this.assertValue(selection.value);
            return new SensitiveString(selection.value);
        }
        const ref = parseSecretRef(selection.ref);
        const allowed = await this.optionsForInternal(owner, env, scope);
        if (!allowed.some(option => option.ref === ref)) throw new BadRequestException("SECRET_REFERENCE_UNAVAILABLE");
        const [groupName, keyName] = ref.split("/");
        const secret = await this.findSecret(groupName, keyName);
        return new SensitiveString(await this.resolveValue(secret, ref, env, ownerCaller(owner)));
    }

    /** 删除保护：按分组（整组）或 `分组/键名`（单键）检查绑定，被引用时拒绝并列出使用方。 */
    async assertNotBound(target: { group: string; key?: string }, manager?: EntityManager): Promise<void> {
        const repo = manager ? manager.getRepository(SecretBindingEntity) : this.bindings;
        const rows = await repo.createQueryBuilder("b")
            .where("b.group_name = :group", { group: target.group })
            .andWhere(target.key ? "b.key_name = :key" : "1 = 1", target.key ? { key: target.key } : {})
            .getMany();
        if (!rows.length) return;
        const usages: SecretUsage[] = rows.map(row => ({ ownerType: row.ownerType, ownerId: row.ownerId, field: row.field, env: row.env }));
        await this.log(null, "delete-blocked", usages.map(u => `${u.ownerType}:${u.ownerId}/${u.field}`).join(","), {}, "SECRET_IN_USE");
        throw new ConflictException({ code: "SECRET_IN_USE", message: "SECRET_IN_USE", usages });
    }

    /** 把资源专用密钥提升为共享，要求 secrets:write；共享密钥可被同环境的其他资源选用。 */
    async promoteToShared(actor: SecretActor, groupName: string, keyName: string): Promise<SecretMetadata> {
        await this.assertPerm(actor, "platform:secrets:write");
        const secret = await this.findSecret(groupName, keyName);
        const previousOwner = secret.ownerType ? `${secret.ownerType}:${secret.ownerId}` : null;
        if (secret.ownerType) {
            secret.ownerType = null;
            secret.ownerId = null;
            await this.secrets.save(secret);
        }
        await this.log(actor, "promote-shared", `${groupName}/${keyName}`, { previousOwner });
        return (await this.withUsages([await this.toMetadata(secret, groupName)]))[0];
    }

    /** 编辑显示名与备注；名称本身不可改。 */
    async updateMetadata(actor: SecretActor, groupName: string, keyName: string, patch: { label?: string; note?: string }): Promise<SecretMetadata> {
        await this.assertPerm(actor, "platform:secrets:write");
        const secret = await this.findSecret(groupName, keyName);
        if (patch.label !== undefined) secret.label = cleanLabel(patch.label);
        if (patch.note !== undefined) secret.note = patch.note.trim().slice(0, 512) || null;
        await this.secrets.save(secret);
        await this.log(actor, "update-metadata", `${groupName}/${keyName}`);
        return (await this.withUsages([await this.toMetadata(secret, groupName)]))[0];
    }

    private assertValue(value: unknown): asserts value is string {
        if (typeof value !== "string" || !value.length || value.length > 8192 || /[\0]/.test(value)) throw new BadRequestException("INVALID_SECRET_VALUE");
    }
}

/** 行值 IN 在 SQLite 不可用：按 `分组/键名` 生成可移植的 OR 条件。 */
function refConditions(refs: Array<{ groupName: string; keyName: string }>, groupAlias: string, secretAlias: string): string {
    return refs.map((_, index) => `(${groupAlias}.name = :g${index} AND ${secretAlias}.key_name = :k${index})`).join(" OR ");
}
function refParameters(refs: Array<{ groupName: string; keyName: string }>): Record<string, string> {
    return Object.fromEntries(refs.flatMap((ref, index) => [[`g${index}`, ref.groupName], [`k${index}`, ref.keyName]]));
}

/** `分组/键名` 的唯一合法形态。 */
export function parseSecretRef(ref: string): string {
    if (typeof ref !== "string" || ref.length > 129) throw new BadRequestException("INVALID_REF");
    const parts = ref.split("/");
    if (parts.length !== 2 || !SECRET_GROUP_PATTERN.test(parts[0]) || !SECRET_KEY_PATTERN.test(parts[1])) throw new BadRequestException("INVALID_REF");
    return ref;
}

function cleanLabel(label: unknown): string | null {
    if (label === undefined || label === null) return null;
    if (typeof label !== "string") throw new BadRequestException("INVALID_SECRET_LABEL");
    const value = label.trim().slice(0, 128);
    return value || null;
}

export function newSecretRef(): string {
    return `secret_${randomUUID()}`;
}
