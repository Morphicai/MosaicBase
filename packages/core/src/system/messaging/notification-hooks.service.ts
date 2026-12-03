import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import { Connection, EntityManager } from "typeorm";
import { OperationLogService } from "../../shared/services/operation-log.service";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { SecretsService } from "../secrets/secrets.service";
import { NotificationSceneEntity } from "./notification-configuration.entity";
import { NotificationHookEntity, NotificationHookSigningOwnerEntity } from "./notification-hook.entity";
import { NotificationScenesService, uniqueViolation } from "./notification-scenes.service";
import { messageObject, messageText } from "./notification-render";
import { normalizeSupabaseSigningSecret, readSupabaseSms } from "./notification-supabase-sms";

const hookPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
const defaultEnvironment = "default";

@Injectable()
export class NotificationHooksService {
    constructor(@InjectConnection() private readonly db: Connection, private readonly secrets: SecretsService,
        private readonly scenes: NotificationScenesService, private readonly logs: OperationLogService) {}

    list() {
        return serializeSqliteTransaction(this.db, async () => {
            const rows = await this.db.manager.find(NotificationHookEntity, { order: { name: "ASC", id: "ASC" } });
            return Promise.all(rows.map(async row => view(row, await this.signingConfigured(row.id))));
        });
    }

    async create(raw: unknown, actor: string) {
        const input = messageObject(raw, ["name", "projectLabel", "sceneKey", "legacyLogin"]);
        const sceneKey = messageText(input.sceneKey, 64);
        const row = this.db.manager.create(NotificationHookEntity, {
            id: randomUUID(), name: messageText(input.name, 100).trim(), projectLabel: messageText(input.projectLabel, 100).trim(),
            sceneKey, legacyLogin: boolean(input.legacyLogin, false), enabled: false, revision: 1,
            lastVerifiedAtMs: null, lastResult: null,
        });
        await databaseTransaction(this.db.manager, async manager => {
            const scene = await manager.findOne(NotificationSceneEntity, sceneKey);
            if (!scene || scene.channel !== "sms" || scene.purpose !== "authentication" || scene.authSlot !== "verification-code") {
                throw new BadRequestException("MESSAGE_HOOK_SCENE_INVALID");
            }
            await manager.insert(NotificationHookEntity, row);
        });
        await this.audit("hook-created", actor, row);
        return view(row, false);
    }

    async update(id: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "name", "projectLabel", "legacyLogin", "enabled"]);
        const row = await this.read(id);
        revision(row, input.revision);
        const enabled = boolean(input.enabled, row.enabled);
        const legacyLogin = boolean(input.legacyLogin, row.legacyLogin);
        if (row.enabled && legacyLogin !== row.legacyLogin && enabled) throw new ConflictException("MESSAGE_HOOK_DISABLE_BEFORE_COMPATIBILITY_CHANGE");
        if (enabled && !(await this.signingConfigured(row.id))) throw new BadRequestException("MESSAGE_HOOK_SECRET_REQUIRED");
        const plan = enabled ? await this.scenes.checkHookRoute(row.sceneKey) : null;
        const next = await databaseTransaction(this.db.manager, async manager => {
            const current = await this.lock(manager, id);
            revision(current, row.revision);
            if (plan) await plan.assertCurrent(manager);
            const updated = { ...current, enabled, legacyLogin, revision: row.revision + 1,
                name: input.name === undefined ? current.name : messageText(input.name, 100).trim(),
                projectLabel: input.projectLabel === undefined ? current.projectLabel : messageText(input.projectLabel, 100).trim(),
            };
            return manager.save(NotificationHookEntity, updated);
        });
        await this.audit("hook-updated", actor, next);
        return view(next, await this.signingConfigured(next.id));
    }

    async rotate(id: string, raw: unknown, actor: string) {
        const input = messageObject(raw, ["revision", "signingSecret", "keyName"]);
        const { secret, digest } = normalizeSupabaseSigningSecret(input.signingSecret);
        let next: NotificationHookEntity;
        try {
            next = await databaseTransaction(this.db.manager, async manager => {
                const row = await this.lock(manager, id);
                revision(row, input.revision);
                const owner = await manager.findOne(NotificationHookSigningOwnerEntity, digest);
                if (owner && owner.hookId !== id) throw new ConflictException("MESSAGE_HOOK_SECRET_ALREADY_USED");
                if (!owner) await manager.insert(NotificationHookSigningOwnerEntity, { digest, hookId: id });
                await this.secrets.bindInternal(hookOwner(id), "signing", defaultEnvironment, { value: secret, group: "messaging", key: signingKeyName(input.keyName, row), autoName: input.keyName === undefined }, {}, undefined, manager);
                row.revision++;
                row.lastResult = null;
                row.lastVerifiedAtMs = null;
                return manager.save(NotificationHookEntity, row);
            });
        } catch (error) {
            if (uniqueViolation(error)) throw new ConflictException("MESSAGE_HOOK_SECRET_ALREADY_USED");
            throw error;
        }
        await this.audit("hook-signing-secret-rotated", actor, next);
        return view(next, true);
    }

    /** 是否已绑定签名密钥；列表与启用校验共用。 */
    private async signingConfigured(id: string): Promise<boolean> {
        return (await this.secrets.internalBindings(hookOwner(id), defaultEnvironment)).some(binding => binding.field === "signing");
    }

    async receive(id: string, body: Buffer, headers: Readonly<Record<string, unknown>>, deadlineAtMs: number) {
        const row = await this.read(id);
        if (!row.enabled) throw new ForbiddenException("MESSAGE_HOOK_UNAVAILABLE");
        let secret: string;
        try { secret = (await this.secrets.resolveBinding(hookOwner(id), "signing", defaultEnvironment, `messaging:hook:${id}`)).reveal(); }
        catch { throw new ForbiddenException("MESSAGE_HOOK_UNAVAILABLE"); }
        const input = readSupabaseSms(secret, body, headers, row.legacyLogin);
        const verifiedAt = String(Date.now());
        let result = "unavailable";
        try {
            const sent = await this.scenes.dispatch({
                origin: "hook", sourceId: row.id, sceneKey: row.sceneKey, idempotencyKey: input.id,
                recipient: input.recipient, variables: { verificationCode: input.code },
                sourceFingerprint: input.fingerprint, deadlineAtMs,
            }, undefined, async manager => {
                const current = await this.lock(manager, row.id);
                if (!current.enabled || current.revision !== row.revision) throw new ForbiddenException("MESSAGE_HOOK_UNAVAILABLE");
            });
            result = sent.accepted ? "accepted" : sent.state;
            return sent.accepted;
        } finally {
            // Diagnostics cannot change the outcome of an already recorded send.
            void databaseTransaction(this.db.manager, async manager => {
                await manager.createQueryBuilder().update(NotificationHookEntity)
                    .set({ lastVerifiedAtMs: verifiedAt, lastResult: result })
                    .where({ id: row.id, revision: row.revision })
                    .andWhere("(last_verified_at_ms IS NULL OR last_verified_at_ms <= :verifiedAt)", { verifiedAt })
                    .execute();
            }).catch(() => undefined);
        }
    }

    private read(id: string) {
        return serializeSqliteTransaction(this.db, () => this.find(this.db.manager, id, false));
    }

    private lock(manager: EntityManager, id: string) { return this.find(manager, id, true); }

    private async find(manager: EntityManager, id: string, lock: boolean) {
        if (!hookPattern.test(id)) throw new NotFoundException("MESSAGE_HOOK_NOT_FOUND");
        const options = lock && ["postgres", "mysql", "mariadb"].includes(manager.connection.options.type)
            ? { lock: { mode: "pessimistic_write" as const } } : {};
        const row = await manager.findOne(NotificationHookEntity, id, options);
        if (!row) throw new NotFoundException("MESSAGE_HOOK_NOT_FOUND");
        return row;
    }

    private audit(action: string, actor: string, row: NotificationHookEntity) {
        return this.logs.createLog({ module: "messaging", action, description: `Messaging ${action}`, userId: actor,
            afterData: { hookId: row.id, revision: row.revision, sceneKey: row.sceneKey, enabled: row.enabled },
        });
    }
}

function hookOwner(id: string) {
    return { type: "message-hook", id };
}

/** 签名密钥的键名：操作者指定，或按项目标识得出可读名称（含非 ASCII 时回退），绝不使用 Hook ID。 */
function signingKeyName(requested: unknown, row: NotificationHookEntity): string {
    if (requested !== undefined) {
        if (typeof requested !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(requested)) throw new BadRequestException("MESSAGE_HOOK_SECRET_INVALID");
        return requested;
    }
    const base = (row.projectLabel || row.name || "SUPABASE_SMS_HOOK").toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    return /^[A-Z][A-Z0-9_]{0,40}$/.test(base) ? `${base}_SIGNING_SECRET` : "SUPABASE_SMS_HOOK_SIGNING_SECRET";
}

function view(row: NotificationHookEntity, signingConfigured: boolean) {
    const { lastVerifiedAtMs, ...rest } = row;
    return {
        ...rest, type: "supabase-send-sms" as const, signingSecretConfigured: signingConfigured,
        lastVerifiedAt: lastVerifiedAtMs === null ? null : new Date(Number(lastVerifiedAtMs)).toISOString(),
    };
}

function revision(row: NotificationHookEntity, expected: unknown) {
    if (row.revision !== expected) throw new ConflictException("MESSAGE_HOOK_REVISION_CONFLICT");
}

function boolean(value: unknown, fallback: boolean) {
    if (value === undefined) return fallback;
    if (typeof value !== "boolean") throw new BadRequestException("INVALID_MESSAGE_HOOK");
    return value;
}
