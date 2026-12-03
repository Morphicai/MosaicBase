import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { Connection, EntityManager } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { SecretEnvironmentEntity } from "../secrets/entities/secret-environment.entity";
import { SECRET_ENV_PATTERN, type SecretActor, type SecretBindingView, type SecretOwner, SecretsService } from "../secrets/secrets.service";
import { NotificationConnectionEntity, NotificationConnectionSettingsEntity } from "./notification-connection.entity";
import { NotificationDriverRegistry } from "./notification-driver.registry";
import type { NotificationConnection, NotificationDriver, NotificationSettings } from "./notification-driver";
import type { NotificationPurpose } from "./notification-configuration.entity";
import { webhookSigningKey } from "./notification-webhook-signature";

type ConnectionView = NotificationConnectionEntity & {
    credentialsConfigured: boolean;
    receiptsConfigured: boolean;
    settings: NotificationSettings;
    purposes: NotificationPurpose[];
};
/** 回执验签密钥在通用绑定里的字段名；发送凭据直接使用驱动声明的字段名。 */
export const RECEIPT_FIELD = "signingSecret";
/**
 * 管理端提交的凭据选择：直接输入的新值（未命名时由本模块给出可读建议名），
 * 已有密钥的 `分组/键名`，或带人工命名的 `{ value, group, key, label? }`。
 */
type SecretSelection = string | { ref: string } | { value: string; group: string; key: string; label?: string };
const SECRET_GROUP = "messaging";
/** 建议键名：`<驱动键>_<字段>`，大写蛇形，不含资源 ID。 */
function suggestedKeyName(driverKey: string, field: string): string {
    const key = `${driverKey}_${field}`.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return /^[A-Z]/.test(key) ? key.slice(0, 64) : `MESSAGING_${field.toUpperCase()}`;
}
/** 模块选择 → 通用绑定选择：未命名的字面值按驱动与字段得到可读名称。 */
function namedSelection(selection: SecretSelection, driverKey: string, field: string): { ref: string } | { value: string; group: string; key: string; label?: string; autoName?: boolean } {
    if (typeof selection === "string") return { value: selection, group: SECRET_GROUP, key: suggestedKeyName(driverKey, field), autoName: true };
    return selection;
}

@Injectable()
export class NotificationConnectionsService {
    constructor(@InjectConnection() private readonly db: Connection,
        private readonly drivers: NotificationDriverRegistry,
        private readonly secrets: SecretsService,
        private readonly logs: OperationLogService) {}

    async list(): Promise<ConnectionView[]> {
        return serializeSqliteTransaction(this.db, async () => {
            const rows = await this.db.manager.find(NotificationConnectionEntity, { order: { name: "ASC", id: "ASC" } });
            return Promise.all(rows.map(async row => toView(row, await this.settingsFor(row), await this.secrets.internalBindings(ownerOf(row)))));
        });
    }

    async create(raw: unknown, actorId: string): Promise<ConnectionView> {
        const input = objectWith(raw, ["name", "driverKey", "environment", "settings", "purposes"]);
        const name = connectionName(input.name);
        const driver = this.driver(input.driverKey);
        const environment = input.environment ?? "default";
        if (typeof environment !== "string" || !SECRET_ENV_PATTERN.test(environment) ||
            (environment !== "default" && !await this.db.manager.findOne(SecretEnvironmentEntity, environment))) {
            throw new BadRequestException("MESSAGE_CONNECTION_ENVIRONMENT_UNKNOWN");
        }
        const config = { settings: this.parseSettings(driver, input.settings), purposes: connectionPurposes(input.purposes) };
        const id = randomUUID();
        const row = this.db.manager.create(NotificationConnectionEntity, {
            id, name, driverKey: driver.descriptor.key, environment, enabled: false, revision: 1, settingsRevision: 1,
            checkState: null, checkedAt: null,
        });
        await this.write(async manager => {
            await manager.insert(NotificationConnectionEntity, row);
            await manager.insert(NotificationConnectionSettingsEntity, { connectionId: id, revision: 1, ...config });
        });
        await this.audit(actorId, "connection-created", row);
        return toView(row, config, []);
    }

    async update(id: string, raw: unknown, actorId: string): Promise<ConnectionView> {
        const input = objectWith(raw, ["revision", "name", "enabled", "settings", "purposes"]);
        const row = await this.require(id);
        this.assertRevision(row, input.revision);
        if (input.enabled !== undefined && typeof input.enabled !== "boolean") throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
        const name = input.name === undefined ? row.name : connectionName(input.name);
        const old = await this.settingsFor(row);
        const driver = this.driver(row.driverKey);
        const settings = input.settings === undefined ? old.settings : this.parseSettings(driver, input.settings);
        if (driver.credentialDestination?.(old.settings) !== driver.credentialDestination?.(settings) &&
            (await this.secrets.internalBindings(ownerOf(row))).some(binding => binding.field !== RECEIPT_FIELD)) {
            throw new BadRequestException("MESSAGE_CREDENTIAL_DESTINATION_LOCKED");
        }
        const purposes = input.purposes === undefined ? old.purposes : connectionPurposes(input.purposes);
        const changed = input.settings !== undefined || input.purposes !== undefined;
        if (changed && input.enabled === true) throw new BadRequestException("MESSAGE_CONNECTION_VERIFY_REQUIRED");
        if (input.enabled === true && !connectionReady(row)) throw new BadRequestException("MESSAGE_CONNECTION_VERIFY_REQUIRED");
        const next: NotificationConnectionEntity = {
            ...row, name, enabled: typeof input.enabled === "boolean" ? input.enabled : row.enabled,
            revision: row.revision + 1, settingsRevision: row.settingsRevision + Number(changed),
            checkState: changed ? null : row.checkState, checkedAt: changed ? null : row.checkedAt,
        };
        await this.write(async manager => {
            const { id: _, ...patch } = next;
            const result = await manager.update(NotificationConnectionEntity, { id, revision: row.revision }, patch);
            if (result.affected !== 1) throw new ConflictException("MESSAGE_CONNECTION_REVISION_CONFLICT");
            if (changed) await manager.insert(NotificationConnectionSettingsEntity, { connectionId: id, revision: next.settingsRevision, settings, purposes });
        });
        await this.audit(actorId, "connection-updated", next);
        return toView(next, { settings, purposes }, await this.secrets.internalBindings(ownerOf(next)));
    }

    /** 发送凭据：每个驱动密钥字段一行绑定；可在同一次请求里混用"已有密钥"与"新值"。 */
    async rotate(id: string, raw: unknown, actorId: string, actor?: SecretActor): Promise<ConnectionView> {
        const input = objectWith(raw, ["revision", "credentials"]);
        const row = await this.require(id);
        this.assertRevision(row, input.revision);
        const config = await this.settingsFor(row);
        const driver = this.driver(row.driverKey);
        const fields = driver.descriptor.fields.filter(field => field.type === "secret");
        const credentials = Object.fromEntries(Object.entries(objectWith(input.credentials, fields.map(field => field.key)))
            .map(([key, value]) => [key, secretSelection(value)]));
        if (!Object.keys(credentials).length) throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
        // Internal callers may only write literal values; choosing an existing secret needs the operator's permissions.
        // Internal callers may supply a named literal; choosing an existing secret requires the operator.
        if (!actor && Object.values(credentials).some(value => typeof value === "object" && value !== null && "ref" in value)) throw new ForbiddenException("PERMISSION_DENIED");
        if (actor) await this.secrets.assertCanBind(actor, ownerOf(row));
        const owner = ownerOf(row);
        const resolved: Record<string, string> = {};
        const named = Object.fromEntries(Object.entries(credentials).map(([key, selection]) => [key, namedSelection(selection, row.driverKey, key)]));
        for (const [key, selection] of Object.entries(named)) resolved[key] = (await this.selection(owner, key, row.environment, selection, actor)).reveal();
        this.configure(driver, config.settings, { ...await this.currentCredentials(row, config.settings, Object.keys(resolved)), ...resolved });
        const next: NotificationConnectionEntity = { ...row, revision: row.revision + 1, checkState: null, checkedAt: null };
        await this.write(async manager => {
            const result = await manager.update(NotificationConnectionEntity, { id, revision: row.revision }, { revision: next.revision, checkState: null, checkedAt: null });
            if (result.affected !== 1) throw new ConflictException("MESSAGE_CONNECTION_REVISION_CONFLICT");
            for (const [key, selection] of Object.entries(named)) await this.secrets.bindInternal(owner, key, row.environment, selection, {}, actor, manager);
        });
        await this.audit(actorId, "connection-credentials-rotated", next);
        return toView(next, config, await this.secrets.internalBindings(owner));
    }

    /** 回执验签密钥：单个字段 `signingSecret`，供应商需要能校验回执签名。 */
    async configureReceipt(id: string, raw: unknown, actorId: string, actor?: SecretActor) {
        const input = objectWith(raw, ["revision", "signingSecret"]);
        const row = await this.require(id);
        this.assertRevision(row, input.revision);
        const signingSecret = secretSelection(input.signingSecret);
        const settings = await this.settingsFor(row);
        const driver = this.driver(row.driverKey);
        if (!driver.verifyReceipt) throw new BadRequestException("INVALID_MESSAGE_RECEIPT_CONFIGURATION");
        if (!actor && typeof signingSecret === "object" && signingSecret !== null && "ref" in signingSecret) throw new ForbiddenException("PERMISSION_DENIED");
        const owner = ownerOf(row);
        if (actor) await this.secrets.assertCanBind(actor, owner);
        const named = namedSelection(signingSecret, row.driverKey, "RECEIPT_SECRET");
        const secret = (await this.selection(owner, RECEIPT_FIELD, row.environment, named, actor)).reveal();
        if (!webhookSigningKey(secret)) throw new BadRequestException("INVALID_MESSAGE_RECEIPT_CONFIGURATION");
        const next = { ...row, revision: row.revision + 1 };
        await this.write(async manager => {
            const result = await manager.update(NotificationConnectionEntity, { id, revision: row.revision }, { revision: next.revision });
            if (result.affected !== 1) throw new ConflictException("MESSAGE_CONNECTION_REVISION_CONFLICT");
            await this.secrets.bindInternal(owner, RECEIPT_FIELD, row.environment, named, {}, actor, manager);
        });
        await this.audit(actorId, "connection-receipt-configured", next);
        return toView(next, await this.settingsFor(next), await this.secrets.internalBindings(owner));
    }

    async receiptVerifier(id: string) {
        const row = await this.require(id);
        const driver = this.driver(row.driverKey);
        if (!driver.verifyReceipt) throw new NotFoundException("MESSAGE_RECEIPT_UNAVAILABLE");
        let secret: string;
        const binding = (await this.secrets.internalBindings(ownerOf(row), row.environment)).find(item => item.field === RECEIPT_FIELD);
        try { secret = (await this.secrets.resolveBinding(ownerOf(row), RECEIPT_FIELD, row.environment, `messaging:connection:${id}`)).reveal(); }
        catch { throw new NotFoundException("MESSAGE_RECEIPT_UNAVAILABLE"); }
        if (!binding) throw new NotFoundException("MESSAGE_RECEIPT_UNAVAILABLE");
        // `ref` 标识这一版回执配置；保存回执时复核它未变，密钥轮换后迟到的回执不能落库。
        const ref = `${binding.ref}@${binding.updatedAt}`;
        return { ref, verify: (body: Buffer, headers: Readonly<Record<string, unknown>>) => driver.verifyReceipt(secret, body, headers) };
    }

    /** 当前回执配置标识，供回执入口在保存前复核；传入事务 manager 时在事务内读取，避免再进串行队列。 */
    async receiptRef(id: string, manager?: EntityManager): Promise<string | null> {
        const row = manager ? await manager.findOne(NotificationConnectionEntity, id) : await this.require(id);
        if (!row) return null;
        const binding = (await this.secrets.internalBindings(ownerOf(row), row.environment)).find(item => item.field === RECEIPT_FIELD);
        return binding ? `${binding.ref}@${binding.updatedAt}` : null;
    }

    async check(id: string, raw: unknown, actorId: string): Promise<ConnectionView> {
        const input = objectWith(raw, ["revision"]);
        const row = await this.require(id);
        this.assertRevision(row, input.revision);
        const settings = await this.settingsFor(row);
        const driver = this.driver(row.driverKey);
        let checkState: NotificationConnectionEntity["checkState"];
        try {
            const config = this.configure(driver, settings.settings, await this.credentialsFor(row, settings.settings));
            if (driver.check) {
                const signal = AbortSignal.timeout(2_500);
                await Promise.race([driver.check(config, signal), new Promise<void>((_, reject) => {
                    signal.addEventListener("abort", () => reject(new Error("check deadline")), { once: true });
                })]);
            }
            checkState = driver.check ? "verified" : "configuration-valid";
        } catch {
            checkState = "failed";
        }
        const checkedAt = new Date();
        const result = await this.write(manager => manager.update(NotificationConnectionEntity, { id, revision: row.revision }, {
            checkState, checkedAt, revision: row.revision + 1,
        }));
        if (result.affected !== 1) throw new ConflictException("MESSAGE_CONNECTION_REVISION_CONFLICT");
        const next = { ...row, checkState, checkedAt, revision: row.revision + 1 };
        await this.audit(actorId, "connection-checked", next);
        return toView(next, settings, await this.secrets.internalBindings(ownerOf(next)));
    }

    /** Load the frozen settings for the published binding and only this connection's credentials. */
    async resolveForDelivery(id: string, settingsRevision: number | undefined, environment: string) {
        const row = await this.require(id);
        if (!row.enabled || row.environment !== environment) throw new ServiceUnavailableException("MESSAGE_CONNECTION_UNAVAILABLE");
        return this.deliveryConfiguration(row, settingsRevision ?? row.settingsRevision);
    }

    async resolveForStatusQuery(id: string, settingsRevision: number) {
        return this.deliveryConfiguration(await this.require(id), settingsRevision);
    }

    private async deliveryConfiguration(row: NotificationConnectionEntity, settingsRevision: number) {
        const settings = await this.settingsFor(row, settingsRevision);
        const driver = this.driver(row.driverKey);
        const credentials = await this.credentialsFor(row, settings.settings);
        // 凭据"身份"= 各字段的绑定行与更新时间，供启用证据哈希；绝不把明文或密钥版本写进证据。
        const bindings = await this.secrets.internalBindings(ownerOf(row), row.environment);
        const credentialsKey = bindings.filter(binding => binding.field !== RECEIPT_FIELD)
            .map(binding => `${binding.field}=${binding.ref}@${binding.updatedAt}`).sort().join("|");
        return { row, driver, purposes: settings.purposes, config: this.configure(driver, settings.settings, credentials), credentialsKey };
    }

    private require(id: string): Promise<NotificationConnectionEntity> {
        return serializeSqliteTransaction(this.db, async () => {
            const row = await this.db.manager.findOne(NotificationConnectionEntity, id);
            if (!row) throw new NotFoundException("MESSAGE_CONNECTION_NOT_FOUND");
            return row;
        });
    }

    private async settingsFor(row: NotificationConnectionEntity, revision = row.settingsRevision) {
        const settings = await this.db.manager.findOne(NotificationConnectionSettingsEntity, { connectionId: row.id, revision });
        if (!settings) throw new ServiceUnavailableException("MESSAGE_CONNECTION_SETTINGS_UNAVAILABLE");
        return settings;
    }

    private driver(key: unknown): NotificationDriver {
        try {
            if (typeof key === "string") return this.drivers.get(key);
        } catch { /* Type names are not echoed back. */ }
        throw new BadRequestException("MESSAGE_DRIVER_UNKNOWN");
    }

    private configure(driver: NotificationDriver, settings: unknown, credentials: unknown): NotificationConnection {
        try { return this.drivers.configure(driver.descriptor.key, settings, credentials); }
        catch { throw new BadRequestException("INVALID_MESSAGE_CONNECTION"); }
    }

    private parseSettings(driver: NotificationDriver, settings: unknown): NotificationSettings {
        try { return this.drivers.parseSettings(driver.descriptor.key, settings); }
        catch { throw new BadRequestException("INVALID_MESSAGE_CONNECTION"); }
    }

    /** 解析一个候选选择（不保存）；选用已有密钥必须带操作者，由平台核绑定权限。 */
    private selection(owner: SecretOwner, field: string, env: string, selection: Parameters<SecretsService["resolveSelection"]>[3], actor?: SecretActor) {
        if (!actor && "ref" in selection) throw new ForbiddenException("PERMISSION_DENIED");
        return this.secrets.resolveSelection(owner, field, env, selection);
    }

    /** 除本次要替换的字段外，读取连接当前已绑定的其余凭据，保证 configure() 看到完整凭据集。 */
    private async currentCredentials(row: NotificationConnectionEntity, settings: NotificationSettings, replacing: string[]): Promise<Record<string, string>> {
        const driver = this.driver(row.driverKey);
        const keys = driver.descriptor.fields.filter(field => field.type === "secret" && !replacing.includes(field.key)).map(field => field.key);
        return Object.fromEntries(await Promise.all(keys.map(async key => {
            try { return [key, (await this.secrets.resolveBinding(ownerOf(row), key, row.environment, `messaging:connection:${row.id}`)).reveal()]; }
            catch { return [key, ""]; }
        })));
    }

    /** 发送时按绑定取值；任一必需字段缺失即视为凭据不可用。 */
    private async credentialsFor(row: NotificationConnectionEntity, settings: NotificationSettings): Promise<Record<string, string>> {
        const driver = this.driver(row.driverKey);
        const keys = driver.descriptor.fields.filter(field => field.type === "secret").map(field => field.key);
        try {
            return Object.fromEntries(await Promise.all(keys.map(async key =>
                [key, (await this.secrets.resolveBinding(ownerOf(row), key, row.environment, `messaging:connection:${row.id}`)).reveal()])));
        } catch { throw new ServiceUnavailableException("MESSAGE_CREDENTIAL_UNAVAILABLE"); }
    }

    private assertRevision(row: NotificationConnectionEntity, revision: unknown) {
        if (row.revision !== revision) throw new ConflictException("MESSAGE_CONNECTION_REVISION_CONFLICT");
    }

    private async audit(actorId: string, action: string, row: NotificationConnectionEntity) {
        await this.logs.createLog({
            module: "messaging", action, description: `Messaging ${action}`, userId: actorId,
            afterData: { connectionId: row.id, revision: row.revision, enabled: row.enabled, checkState: row.checkState },
        });
    }

    receiptBaseUrl() {
        const configured = process.env.MOSAIC_MESSAGING_PUBLIC_URL || process.env.MOSAIC_PORTAL_PUBLIC_URL || process.env.SITE_PUBLIC_URL;
        if (!configured) return null;
        try {
            const url = new URL(configured);
            return url.protocol === "https:" && !url.username && !url.password ? url.origin : null;
        } catch { return null; }
    }

    private async write<T>(action: (manager: EntityManager) => Promise<T>): Promise<T> {
        try {
            return await databaseTransaction(this.db.manager, action);
        } catch (error) {
            const code = error?.driverError?.code ?? error?.code;
            if (["23505", "ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code)) {
                throw new ConflictException("MESSAGE_CONNECTION_CONFLICT");
            }
            throw error;
        }
    }
}

function secretSelection(value: unknown): SecretSelection {
    if (typeof value === "string") return value;
    const keys = Object.keys(value && typeof value === "object" && !Array.isArray(value) ? value as object : {});
    if (keys.length === 1 && keys[0] === "ref") {
        const { ref } = objectWith(value, ["ref"]);
        if (typeof ref !== "string" || ref.length > 129) throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
        return { ref };
    }
    const input = objectWith(value, ["value", "group", "key", "label"]);
    const { value: literal, group, key, label } = input as { value?: unknown; group?: unknown; key?: unknown; label?: unknown };
    if (typeof literal !== "string" || typeof group !== "string" || typeof key !== "string") throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
    if (label !== undefined && typeof label !== "string") throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
    return { value: literal, group, key, ...(label !== undefined ? { label: label as string } : {}) };
}

export function connectionReady(row: NotificationConnectionEntity) {
    return row.checkState === "configuration-valid" || row.checkState === "verified";
}

export function messagingEnvironment() {
    const environment = process.env.MOSAIC_MESSAGING_ENVIRONMENT ?? "default";
    if (!SECRET_ENV_PATTERN.test(environment)) throw new ServiceUnavailableException("MESSAGE_ENVIRONMENT_INVALID");
    return environment;
}

function ownerOf(row: NotificationConnectionEntity): SecretOwner {
    return { type: "message-connection", id: row.id };
}

function toView(row: NotificationConnectionEntity, { settings, purposes }: Pick<NotificationConnectionSettingsEntity, "settings" | "purposes">,
    bindings: SecretBindingView[]): ConnectionView {
    return { ...row, credentialsConfigured: bindings.some(binding => binding.field !== RECEIPT_FIELD), receiptsConfigured: bindings.some(binding => binding.field === RECEIPT_FIELD), settings, purposes };
}

function connectionPurposes(value: unknown): NotificationPurpose[] {
    if (value === undefined) return ["transactional"];
    if (!Array.isArray(value) || !value.length || value.length > 2 || new Set(value).size !== value.length ||
        value.some(item => item !== "authentication" && item !== "transactional")) {
        throw new BadRequestException("INVALID_MESSAGE_CONNECTION_PURPOSE");
    }
    return value;
}

function objectWith(value: unknown, allowed: readonly string[]): Record<string, unknown> {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !allowed.includes(key))) {
        throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
    }
    return value as Record<string, unknown>;
}

function connectionName(input: unknown): string {
    if (typeof input !== "string" || !input.trim() || input.trim().length > 64 || /[\r\n\x00]/.test(input)) {
        throw new BadRequestException("INVALID_MESSAGE_CONNECTION");
    }
    return input.trim();
}
