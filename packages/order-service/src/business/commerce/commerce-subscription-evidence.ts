import { ConflictException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { ProviderPaymentAttempt, ProviderSubscription, ProviderSubscriptionTransaction, SubscriptionBinding } from "@mosaic-base/commerce-contract";
import type { EntityManager } from "typeorm";
import { CommerceBillingPeriod, CommerceOrder, CommercePayment, CommerceSubscription } from "./commerce.entity";

export function providerReference(value: unknown): value is string {
    return typeof value === "string" && value.length > 0 && value.length <= 192 && !/[\s\x00-\x1f]/.test(value);
}

function utc(value: string): string {
    const timestamp = Date.parse(value);
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/.test(value) ||
        !Number.isFinite(timestamp)) {
        throw new ConflictException("Invalid provider timestamp");
    }
    return new Date(timestamp).toISOString();
}

export function subscriptionBinding(record: CommerceSubscription): SubscriptionBinding {
    const { connectionId, externalSubscriptionId, appKey, realmKey, userId, mode } = record;
    return { connectionId, externalSubscriptionId, appKey, buyer: { realmKey, userId }, mode };
}

function verifyBinding(expected: SubscriptionBinding, actual: SubscriptionBinding): void {
    if (!providerReference(expected.externalSubscriptionId) || actual.connectionId !== expected.connectionId ||
        actual.externalSubscriptionId !== expected.externalSubscriptionId || actual.appKey !== expected.appKey ||
        actual.buyer?.realmKey !== expected.buyer.realmKey || actual.buyer?.userId !== expected.buyer.userId ||
        actual.mode !== expected.mode) throw new ConflictException("Provider subscription binding conflicts");
}

export function subscriptionState(expected: SubscriptionBinding, snapshot: ProviderSubscription) {
    verifyBinding(expected, snapshot);
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 1 ||
        !["active", "past_due", "canceled"].includes(snapshot.status)) {
        throw new ConflictException("Invalid provider subscription state");
    }
    return { revision: snapshot.revision, status: snapshot.status,
        nextChargeAt: snapshot.nextChargeAt === null ? null : utc(snapshot.nextChargeAt),
        cancelEffectiveAt: snapshot.cancelEffectiveAt === null ? null : utc(snapshot.cancelEffectiveAt) };
}

export function verifyTransaction(subscription: CommerceSubscription, transaction: ProviderSubscriptionTransaction,
    kind: ProviderSubscriptionTransaction["kind"]) {
    verifyBinding(subscriptionBinding(subscription), transaction);
    const { amountMinor, currency, productCode } = subscription.product;
    const { externalTransactionId } = transaction;
    const verifiedAmount = kind === "renewal" && subscription.providerCode === "paddle"
        ? Number.isSafeInteger(transaction.amountMinor) && transaction.amountMinor > 0
        : transaction.amountMinor === amountMinor;
    if (!verifiedAmount || transaction.currency !== currency || transaction.productCode !== productCode ||
        transaction.kind !== kind || !providerReference(externalTransactionId) || !Array.isArray(transaction.attempts)) {
        throw new ConflictException("Provider transaction conflicts with the subscription terms");
    }
    const startsAt = utc(transaction.startsAt);
    const endsAt = utc(transaction.endsAt);
    if (endsAt <= startsAt) throw new ConflictException("Invalid provider billing period");

    const attempts: ProviderPaymentAttempt[] = [];
    const seen = new Set<string>();
    let successes = 0;
    for (const { externalAttemptId, status, paidAt } of transaction.attempts) {
        if (!providerReference(externalAttemptId) || seen.has(externalAttemptId) ||
            !["pending", "failed", "succeeded"].includes(status) || (status === "succeeded") !== (paidAt !== null)) {
            throw new ConflictException("Invalid provider payment attempt");
        }
        if (status === "succeeded" && ++successes > 1) throw new ConflictException("Multiple successful provider payments");
        seen.add(externalAttemptId);
        attempts.push({ externalAttemptId, status, paidAt: paidAt === null ? null : utc(paidAt) });
    }
    return { externalTransactionId, startsAt, endsAt, attempts };
}

export async function bindInitialSubscription(manager: EntityManager, order: CommerceOrder, payment: CommercePayment,
    connectionId: string, externalRef: string, evidence: NonNullable<import("@mosaic-base/commerce-contract").PaymentResult["initialSubscription"]>) {
    const { subscription: snapshot, transaction } = evidence;
    const binding = { connectionId, externalSubscriptionId: snapshot.externalSubscriptionId, appKey: order.appKey,
        buyer: { realmKey: order.realmKey, userId: order.userId }, mode: payment.mode };
    const subscription: CommerceSubscription = {
        subscriptionId: randomUUID(), initialOrderNo: order.orderNo, product: order.product, providerCode: payment.providerCode,
        connectionId, externalSubscriptionId: binding.externalSubscriptionId, appKey: order.appKey, realmKey: order.realmKey,
        userId: order.userId, mode: payment.mode, ...subscriptionState(binding, snapshot),
    };
    const { attempts, ...facts } = verifyTransaction(subscription, transaction, "initial");
    const capture = attempts.find(attempt => attempt.status === "succeeded");
    if (!capture?.paidAt || facts.externalTransactionId !== externalRef) {
        throw new ConflictException("Initial transaction does not confirm the original payment");
    }
    await manager.insert(CommerceSubscription, subscription);
    await manager.insert(CommerceBillingPeriod, { ...facts, periodId: randomUUID(), subscriptionId: subscription.subscriptionId,
        orderNo: order.orderNo, connectionId, paidAt: capture.paidAt });
    return { paidAt: capture.paidAt, externalAttemptId: capture.externalAttemptId };
}
