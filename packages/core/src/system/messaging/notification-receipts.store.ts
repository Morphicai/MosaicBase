import { createHash, randomUUID } from "node:crypto";
import { EntityManager, IsNull, LessThan } from "typeorm";
import { NotificationConnectionEntity } from "./notification-connection.entity";
import { NotificationAttemptEntity, NotificationEventEntity, NotificationMessageEntity, NotificationReceiptEntity } from "./notification-delivery.entity";
import type { NotificationProviderReceipt } from "./notification-driver";

const pendingLifetime = 24 * 60 * 60 * 1000;
const eventRank = { received: 0, unknown: 0, accepted: 1, failed: 2, delivered: 3 };

export function lockReceiptConnection(manager: EntityManager, id: string) {
    return manager.findOne(NotificationConnectionEntity, id, ["postgres", "mysql", "mariadb"].includes(manager.connection.options.type)
        ? { lock: { mode: "pessimistic_write" } } : {});
}

export async function saveReceipt(manager: EntityManager, connectionId: string, event: NotificationProviderReceipt): Promise<void> {
    const id = createHash("sha256").update(JSON.stringify([connectionId, event.eventId])).digest("hex");
    if (await manager.findOne(NotificationReceiptEntity, id)) return;
    const now = Date.now();
    const pending = { connectionId, attemptId: IsNull() };
    await manager.delete(NotificationReceiptEntity, { ...pending, receivedAtMs: LessThan(now - pendingLifetime) });
    const attempts = (await manager.find(NotificationAttemptEntity, { connectionId, providerMessageId: event.providerMessageId }))
        .filter(row => row.providerMessageId === event.providerMessageId);
    // A provider identifier that maps to multiple sends cannot prove which one the receipt refers to.
    const attempt = attempts.length === 1 ? attempts[0] : null;
    if (!attempt && await manager.count(NotificationReceiptEntity, pending) >= 1000) return;

    const row = manager.create(NotificationReceiptEntity, {
        id, connectionId, providerMessageId: event.providerMessageId, state: event.state, receivedAtMs: now,
        occurredAtMs: event.occurredAt.valueOf(), attemptId: null,
        code: event.code && /^[a-z][a-z0-9_]{0,63}$/.test(event.code) ? event.code : null,
    });
    await manager.insert(NotificationReceiptEntity, row);
    if (attempt) await attach(manager, attempt, row);
}

export async function reconcileReceipts(manager: EntityManager, attemptId: string): Promise<void> {
    const attempt = await manager.findOneOrFail(NotificationAttemptEntity, attemptId);
    if (!attempt.providerMessageId) return;
    const matches = (await manager.find(NotificationAttemptEntity, {
        connectionId: attempt.connectionId, providerMessageId: attempt.providerMessageId,
    })).filter(row => row.providerMessageId === attempt.providerMessageId);
    if (matches.length !== 1) return;
    const receipts = await manager.find(NotificationReceiptEntity, {
        where: { connectionId: attempt.connectionId, providerMessageId: attempt.providerMessageId, attemptId: IsNull() },
        order: { occurredAtMs: "ASC", id: "ASC" },
    });
    for (const receipt of receipts) {
        if (receipt.providerMessageId === attempt.providerMessageId && receipt.receivedAtMs > Date.now() - pendingLifetime) {
            await attach(manager, attempt, receipt);
        }
    }
}

async function attach(manager: EntityManager, attempt: NotificationAttemptEntity, receipt: NotificationReceiptEntity) {
    await manager.update(NotificationReceiptEntity, receipt.id, { attemptId: attempt.id });
    await manager.insert(NotificationEventEntity, {
        id: randomUUID(), attemptId: attempt.id, state: receipt.state, code: receipt.code, occurredAtMs: receipt.occurredAtMs,
    });
    const terminal = attempt.state === "delivered" || attempt.state === "failed";
    if ((terminal && receipt.state === "accepted") || (attempt.receiptAtMs !== null &&
        (receipt.occurredAtMs < attempt.receiptAtMs ||
            (receipt.occurredAtMs === attempt.receiptAtMs && eventRank[receipt.state] <= eventRank[attempt.state])))) return;
    attempt.state = receipt.state;
    attempt.receiptAtMs = receipt.occurredAtMs;
    await manager.update(NotificationAttemptEntity, attempt.id, { state: attempt.state, receiptAtMs: attempt.receiptAtMs });
    await manager.update(NotificationMessageEntity, attempt.messageId, { state: attempt.state });
}
