import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { createHmac, createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { Connection, EntityManager, In } from "typeorm";
import { databaseTransaction, serializeSqliteTransaction } from "../../shared/database/transaction";
import { AuthSecretCipher, readAuthSecretEncryptionKey } from "../client-auth/auth-secret-cipher";
import {
    NotificationAttemptEntity, NotificationEventEntity, NotificationMessageEntity, NotificationMessageState,
    NotificationOrigin, NotificationQuotaEntity,
} from "./notification-delivery.entity";
import type { NotificationAttempt, NotificationSendResult } from "./notification-driver";
import { lockReceiptConnection, reconcileReceipts } from "./notification-receipts.store";
import { NotificationStatusQueryEntity } from "./notification-status-query.entity";

// Authentication and scene authorization are owned by the entry point. Only verified
// origins can reach this service; scene and connection checks in the plan fence dispatch.
export type AuthorizedNotification = Readonly<{
    origin: NotificationOrigin;
    sourceId: string;
    sceneKey: string;
    idempotencyKey: string;
    recipient: string;
    locale?: string;
    variables: Readonly<Record<string, string>>;
    deadlineAtMs: number;
    sourceFingerprint?: string;
}>;

export type NotificationDeliveryPlan = Readonly<{
    connectionId: string;
    connectionRevision: string;
    policyRevision: string;
    templateRevision: string;
    locale: string;
    signedReceipts?: boolean;
    statusQuery?: boolean;
    quota?: { key: string; maxPerMinute: number };
    // Called within the reservation transaction. Inspect/lock configuration only;
    // provider traffic and secret resolution must be outside this transaction.
    assertCurrent(manager: EntityManager): Promise<void>;
    send(attempt: NotificationAttempt): Promise<NotificationSendResult>;
}>;

export type NotificationDeliveryResult = Readonly<{
    messageId: string;
    state: NotificationMessageState;
    accepted: boolean;
}>;

const fixedMinute = 60_000;
const identifier = /^[A-Za-z0-9_.:-]{1,64}$/;
const vendorIdentifier = /^[\x21-\x7e]{1,128}$/;
const safeCode = /^[a-z][a-z0-9_]{0,63}$/;

@Injectable()
export class NotificationDeliveryService {
    constructor(@InjectConnection() private readonly db: Connection) {}

    async dispatch(input: AuthorizedNotification, resolvePlan: () => Promise<NotificationDeliveryPlan>): Promise<NotificationDeliveryResult> {
        assertInput(input);
        const dedupeKey = hash(input.origin === "hook"
            ? [input.origin, input.sourceId, input.idempotencyKey]
            : [input.origin, input.sourceId, input.sceneKey, input.idempotencyKey]);
        const fingerprint = createHmac("sha256", readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY))
            .update(JSON.stringify(["mosaic-messaging-request-v1", dedupeKey, input.recipient, input.locale ?? null,
                Object.entries(input.variables).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0),
                ...(input.sourceFingerprint === undefined ? [] : [input.sourceFingerprint])]))
            .digest("hex");
        const existing = await this.replay(dedupeKey, fingerprint);
        if (existing) return existing;

        let plan: NotificationDeliveryPlan;
        let message: NotificationMessageEntity;
        let attempt: NotificationAttemptEntity;
        try {
            plan = await resolvePlan();
            assertPlan(plan);
            message = this.db.manager.create(NotificationMessageEntity, {
                id: randomUUID(), origin: input.origin, sourceId: input.sourceId, sceneKey: input.sceneKey, dedupeKey, fingerprint,
                state: "received", policyRevision: plan.policyRevision, createdAtMs: Date.now(),
            });
            attempt = this.db.manager.create(NotificationAttemptEntity, {
                id: randomUUID(), messageId: message.id, sequence: 1, connectionId: plan.connectionId,
                connectionRevision: plan.connectionRevision, templateRevision: plan.templateRevision, locale: plan.locale,
                maskedRecipient: maskRecipient(input.recipient), state: "received", providerMessageId: null,
                acceptedAtMs: null, deadlineAtMs: input.deadlineAtMs, receiptAtMs: null,
            });
            await databaseTransaction(this.db.manager, async manager => {
                // The unique insert decides who may reserve a supplier request.
                await manager.insert(NotificationMessageEntity, message);
                await plan.assertCurrent(manager);
                if (Date.now() >= input.deadlineAtMs) throw new ServiceUnavailableException("MESSAGE_DEADLINE");
                if (plan.quota) await consumeQuota(manager, plan.quota, Date.now());
                await manager.insert(NotificationAttemptEntity, attempt);
                if (plan.statusQuery) {
                    const sealed = new AuthSecretCipher(readAuthSecretEncryptionKey(process.env.AUTH_SECRET_ENCRYPTION_KEY))
                        .encrypt({ attemptId: attempt.id, destination: input.recipient, sentAt: String(Date.now()) });
                    await manager.insert(NotificationStatusQueryEntity, {
                        attemptId: attempt.id, ...sealed, expiresAtMs: String(Date.now() + 7 * 24 * 3600_000),
                    });
                }
                await addEvent(manager, attempt.id, "received", null);
            });
        } catch (error) {
            const winner = await this.replay(dedupeKey, fingerprint);
            if (winner) return winner;
            throw error;
        }

        const outcome = await boundedSend(plan, message.id, input.deadlineAtMs);
        await this.recordOutcome(attempt, outcome, plan.signedReceipts, plan.statusQuery);
        return this.readResult(message.id);
    }

    async readResult(messageId: string): Promise<NotificationDeliveryResult> {
        const attempt = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOneOrFail(NotificationAttemptEntity, { messageId, sequence: 1 }));
        if (attempt.state === "received" && attempt.deadlineAtMs <= Date.now()) {
            await this.recordOutcome(attempt, { state: "unknown", code: "unconfirmed_after_deadline" });
        }
        const current = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOneOrFail(NotificationAttemptEntity, attempt.id));
        return { messageId, state: current.state, accepted: current.acceptedAtMs !== null };
    }

    private async replay(dedupeKey: string, fingerprint: string): Promise<NotificationDeliveryResult | undefined> {
        // An unrelated query using SQLite's shared handle would otherwise see our
        // own uncommitted INSERT before the attempt exists or quota is reserved.
        const previous = await serializeSqliteTransaction(this.db, () =>
            this.db.manager.findOne(NotificationMessageEntity, { dedupeKey }));
        if (!previous) return;
        if (!timingSafeEqual(Buffer.from(previous.fingerprint, "hex"), Buffer.from(fingerprint, "hex"))) {
            throw new ConflictException("MESSAGE_IDEMPOTENCY_CONFLICT");
        }
        return this.readResult(previous.id);
    }

    private async recordOutcome(attempt: NotificationAttemptEntity, outcome: NotificationSendResult,
        signedReceipts = false, statusQuery = false): Promise<void> {
        const accepted = outcome.state === "accepted";
        const state = accepted ? "accepted" : outcome.state === "rejected" ? "failed" : "unknown";
        const code = outcome.state === "accepted" ? null : safeCode.test(outcome.code) ? outcome.code : "provider_error";
        await databaseTransaction(this.db.manager, async manager => {
            if (accepted && signedReceipts) await lockReceiptConnection(manager, attempt.connectionId);
            // A concurrent reader may have marked an expired reservation unknown
            // while a confirmed supplier receipt was on its way to this transaction.
            const result = await manager.update(NotificationAttemptEntity, {
                id: attempt.id, state: accepted ? In(["received", "unknown"]) : "received",
            }, {
                state, acceptedAtMs: accepted ? Date.now() : null,
                providerMessageId: outcome.state === "accepted" ? outcome.providerMessageId : null,
            });
            if (result.affected !== 1) return;
            if (!accepted && statusQuery) await manager.delete(NotificationStatusQueryEntity, attempt.id);
            await manager.update(NotificationMessageEntity, attempt.messageId, { state });
            await addEvent(manager, attempt.id, state, code);
            if (accepted && signedReceipts) await reconcileReceipts(manager, attempt.id);
        });
    }
}

async function addEvent(manager: EntityManager, attemptId: string, state: NotificationMessageState, code: string | null) {
    await manager.insert(NotificationEventEntity, { id: randomUUID(), attemptId, state, code, occurredAtMs: Date.now() });
}

async function consumeQuota(manager: EntityManager, quota: NonNullable<NotificationDeliveryPlan["quota"]>, now: number): Promise<void> {
    const windowEndMs = (Math.floor(now / fixedMinute) + 1) * fixedMinute;
    const id = hash([quota.key, windowEndMs]);
    await manager.createQueryBuilder().insert().into(NotificationQuotaEntity)
        .values({ id, windowEndMs, used: 0 }).orIgnore().execute();
    const updated = await manager.createQueryBuilder().update(NotificationQuotaEntity).set({ used: () => "used + 1" })
        .where("id = :id AND used < :max", { id, max: quota.maxPerMinute }).execute();
    if (updated.affected !== 1) throw new HttpException("MESSAGE_QUOTA_EXCEEDED", HttpStatus.TOO_MANY_REQUESTS);
}

async function boundedSend(plan: NotificationDeliveryPlan, messageId: string, deadline: number): Promise<NotificationSendResult> {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { state: "rejected", code: "deadline_before_dispatch" };
    const abort = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timedOut = { state: "unknown", code: "provider_deadline" } as const;
    try {
        const deadlineResult = new Promise<NotificationSendResult>((resolve) => {
            timer = setTimeout(() => { abort.abort(); resolve(timedOut); }, remaining);
        });
        const result = await Promise.race([plan.send({ messageId, signal: abort.signal }), deadlineResult]);
        if (Date.now() >= deadline || abort.signal.aborted) return timedOut;
        if (result.state === "accepted" &&
            (typeof result.providerMessageId !== "string" || !vendorIdentifier.test(result.providerMessageId))) {
            return { state: "unknown", code: "provider_receipt_missing" };
        }
        return result;
    } catch {
        return { state: "unknown", code: abort.signal.aborted ? "provider_deadline" : "provider_transport_unknown" };
    } finally {
        clearTimeout(timer);
    }
}

function assertInput(input: AuthorizedNotification) {
    if (!["service", "auth", "test", "hook"].includes(input.origin) ||
        !validIdentifier(input.sourceId) || !validIdentifier(input.sceneKey) ||
        typeof input.idempotencyKey !== "string" || !/^[\x21-\x7e]{1,256}$/.test(input.idempotencyKey) ||
        typeof input.recipient !== "string" || input.recipient.length === 0 || input.recipient.length > 320 ||
        (input.locale !== undefined && !/^[A-Za-z0-9-]{1,63}$/.test(input.locale)) ||
        !Number.isSafeInteger(input.deadlineAtMs) || input.deadlineAtMs > Date.now() + 30_000 ||
        (input.sourceFingerprint !== undefined && (input.origin !== "hook" || !/^[a-f0-9]{64}$/.test(input.sourceFingerprint))) ||
        !input.variables || typeof input.variables !== "object" || Array.isArray(input.variables)) {
        throw new BadRequestException("INVALID_MESSAGE_INPUT");
    }
    const variables = Object.entries(input.variables);
    if (variables.length > 32 || variables.some(([k, v]) => !identifier.test(k) || typeof v !== "string" || v.length > 4_096)) {
        throw new BadRequestException("INVALID_MESSAGE_INPUT");
    }
}

function assertPlan(plan: NotificationDeliveryPlan) {
    if (![plan.connectionId, plan.connectionRevision, plan.policyRevision, plan.templateRevision].every(validIdentifier) ||
        typeof plan.locale !== "string" || !/^[A-Za-z0-9-]{1,63}$/.test(plan.locale) ||
        (plan.quota && (!plan.quota.key || !Number.isSafeInteger(plan.quota.maxPerMinute) || plan.quota.maxPerMinute < 1))) {
        throw new ServiceUnavailableException("MESSAGE_ROUTE_INVALID");
    }
}

function validIdentifier(value: unknown): value is string {
    return typeof value === "string" && identifier.test(value);
}

function hash(value: readonly (string | number)[]) {
    return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function maskRecipient(recipient: string): string {
    return /^\+?[0-9]{7,15}$/.test(recipient) ? `••••${recipient.slice(-4)}` : recipient.includes("@") ? "••••@••••" : "••••";
}
