import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { randomUUID } from "crypto";
import { EntityManager, Repository } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../client-auth/auth-secret-cipher";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { PermService } from "../perm/perm.service";
import { SecretGroupEntity } from "./entities/secret-group.entity";
import { SecretEntity } from "./entities/secret.entity";
import { SecretValueEntity } from "./entities/secret-value.entity";
import { SecretEnvironmentEntity } from "./entities/secret-environment.entity";

/** 键名约束,与 AuthSecretCipher payload 键约束一致。 */
export const SECRET_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_]{0,63}$/;
/** 分组名:小写 slug。 */
export const SECRET_GROUP_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
/** 环境名:自由命名,小写 slug 形态。 */
export const SECRET_ENV_PATTERN = /^[a-z][a-z0-9-]{0,62}$/;
const DEFAULT_ENVIRONMENT = "default";

export interface SecretActor { id: string; type: string; }

export interface SecretMetadata {
    secretId: string;
    groupName: string;
    keyName: string;
    note: string | null;
    envs: { env: string; version: number; updatedAt: string }[];
    createdAt: string;
    updatedAt: string;
}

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
        return rows.map((g) => ({ groupId: g.groupId, name: g.name, description: g.description, createdAt: g.createdAt }));
    }

    async createGroup(actor: SecretActor, name: string, description?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        if (!SECRET_GROUP_PATTERN.test(name)) throw new BadRequestException("INVALID_GROUP_NAME");
        const existing = await this.groups.findOne({ where: { name } });
        if (existing) throw new ConflictException("GROUP_EXISTS");
        const group = await this.groups.save(this.groups.create({ name, description: description ?? null, createdBy: String(actor.id) }));
        await this.log(actor, "create-group", name);
        return group;
    }

    async deleteGroup(actor: SecretActor, name: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        const group = await this.groups.findOne({ where: { name } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const manager = this.groups.manager;
        await manager.transaction(async (m: EntityManager) => {
            const secrets = await m.getRepository(SecretEntity).find({ where: { groupId: group.groupId } });
            const ids = secrets.map((s) => s.secretId);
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
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const secrets = await this.secrets.find({ where: { groupId: group.groupId }, order: { keyName: "ASC" } });
        return Promise.all(secrets.map((s) => this.toMetadata(s, group.name)));
    }

    async createSecret(actor: SecretActor, groupName: string, keyName: string, note?: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        if (!SECRET_KEY_PATTERN.test(keyName)) throw new BadRequestException("INVALID_KEY_NAME");
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const existing = await this.secrets.findOne({ where: { groupId: group.groupId, keyName } });
        if (existing) throw new ConflictException("SECRET_EXISTS");
        const secret = await this.secrets.save(this.secrets.create({ groupId: group.groupId, keyName, note: note ?? null, createdBy: String(actor.id) }));
        await this.log(actor, "create-secret", `${groupName}/${keyName}`);
        return this.toMetadata(secret, groupName);
    }

    async deleteSecret(actor: SecretActor, groupName: string, keyName: string) {
        await this.assertPerm(actor, "platform:secrets:write");
        const secret = await this.findSecret(groupName, keyName);
        const manager = this.secrets.manager;
        await manager.transaction(async (m: EntityManager) => {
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
        return this.toMetadata(secret, groupName);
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
        const secret = await this.secrets
            .createQueryBuilder("s")
            .innerJoin(SecretGroupEntity, "g", "g.group_id = s.group_id AND g.name = :groupName", { groupName })
            .where("s.key_name = :keyName", { keyName })
            .getOne();
        if (!secret) {
            await this.log(null, "resolve", ref, { caller, env }, "SECRET_NOT_FOUND");
            throw new NotFoundException("SECRET_NOT_FOUND");
        }
        const active = await this.values.findOne({ where: { secretId: secret.secretId, env, isActive: true } });
        if (!active) {
            await this.log(null, "resolve", ref, { caller, env }, "SECRET_ENV_VALUE_MISSING");
            throw new NotFoundException("SECRET_ENV_VALUE_MISSING");
        }
        const cipher = this.getCipher();
        const payload = cipher.decrypt({ encryptedPayload: active.encryptedPayload, iv: active.iv, authTag: active.authTag });
        await this.log(null, "resolve", ref, { caller, env });
        return payload[keyName];
    }

    /**
     * 服务端内部写入:与 resolve 对偶的 SPI,仅站内消费方(Target 凭据写入/
     * 轮换)调用,不经任何 HTTP 路由。分组/键不存在时自动建立(write-only
     * 语义:只添不读);每次写入审计(不记值)。HTTP 面的写入仍走 writeValue。
     */
    async writeInternal(ref: string, env: string, value: string, caller: string): Promise<{ version: number }> {
        const [groupName, keyName] = ref.split("/");
        if (!groupName || !keyName || !SECRET_GROUP_PATTERN.test(groupName) || !SECRET_KEY_PATTERN.test(keyName)) {
            await this.log(null, "write-internal", ref, { caller, env }, "INVALID_REF");
            throw new BadRequestException("INVALID_REF");
        }
        if (!SECRET_ENV_PATTERN.test(env)) throw new BadRequestException("INVALID_ENV_NAME");
        if (typeof value !== "string" || !value.length || value.length > 8192 || /[\0]/.test(value)) {
            await this.log(null, "write-internal", ref, { caller, env }, "INVALID_SECRET_VALUE");
            throw new BadRequestException("INVALID_SECRET_VALUE");
        }
        const manager = this.values.manager;
        const version = await manager.transaction(async (m: EntityManager) => {
            const groupRepo = m.getRepository(SecretGroupEntity);
            const secretRepo = m.getRepository(SecretEntity);
            let group = await groupRepo.findOne({ where: { name: groupName } });
            if (!group) group = await groupRepo.save(groupRepo.create({ name: groupName, description: "auto-created by platform SPI" }));
            let secret = await secretRepo.findOne({ where: { groupId: group.groupId, keyName } });
            if (!secret) secret = await secretRepo.save(secretRepo.create({ groupId: group.groupId, keyName, note: "auto-created by platform SPI" }));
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
        });
        await this.log(null, "write-internal", ref, { caller, env, version });
        return { version };
    }

    // ── 内部 ──────────────────────────────────────────────────

    private async findSecret(groupName: string, keyName: string) {
        const group = await this.groups.findOne({ where: { name: groupName } });
        if (!group) throw new NotFoundException("GROUP_NOT_FOUND");
        const secret = await this.secrets.findOne({ where: { groupId: group.groupId, keyName } });
        if (!secret) throw new NotFoundException("SECRET_NOT_FOUND");
        return secret;
    }

    private async toMetadata(secret: SecretEntity, groupName: string): Promise<SecretMetadata> {
        const values = await this.values.find({ where: { secretId: secret.secretId }, order: { createdAt: "DESC" } });
        const byEnv = new Map<string, { env: string; version: number; updatedAt: string }>();
        for (const v of values) {
            if (v.isActive) byEnv.set(v.env, { env: v.env, version: v.version, updatedAt: v.createdAt.toISOString() });
        }
        return {
            secretId: secret.secretId,
            groupName,
            keyName: secret.keyName,
            note: secret.note,
            envs: [...byEnv.values()],
            createdAt: secret.createdAt.toISOString(),
            updatedAt: secret.updatedAt.toISOString(),
        };
    }
}

export function newSecretRef(): string {
    return `secret_${randomUUID()}`;
}
