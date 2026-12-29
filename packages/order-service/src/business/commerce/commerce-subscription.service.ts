import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { supportsSubscriptions } from "@mosaic-base/commerce-contract";
import type { Buyer, BuyerSubscriptionSummary, ProviderSubscription, ProviderSubscriptionTransaction, SubscriptionView } from "@mosaic-base/commerce-contract";
import type { EntityManager } from "typeorm";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { requireConnection } from "./commerce-channels.service";
import { CommerceBillingPeriod, CommerceEvent, CommerceOrder, CommercePayment, CommerceQuote, CommerceSubscription } from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { requireOrder } from "./commerce-order.service";
import { paymentRequest } from "./commerce-payment.service";
import { buyerCommerceExtensions } from "./commerce-extensions";
import { settlePayment, SUCCESSFUL_PAYMENT_SLOT } from "./commerce-settlement";
import { subscriptionBinding, subscriptionState, verifyTransaction } from "./commerce-subscription-evidence";

type AdminSubscriptionView = SubscriptionView & { cancellationPending?: true };

@Injectable()
export class CommerceSubscriptionService {
    constructor(private readonly db: CommerceDatabase, private readonly providers: PaymentProviderRegistry,
        private readonly events: OrderEventService, private readonly fulfillment: CommerceFulfillmentService) {}

    list(appKey: string, buyer: Buyer, subscriptionGroup?: string): Promise<BuyerSubscriptionSummary[]> {
        return this.db.snapshot(async manager => {
            const { entities, raw } = await manager.createQueryBuilder(CommerceSubscription, "subscription")
                .where({ appKey, realmKey: buyer.realmKey, userId: buyer.userId })
                .addSelect(query => query.select("MAX(period.endsAt)").from(CommerceBillingPeriod, "period")
                    .where("period.subscription_id = subscription.subscription_id AND period.paid_at IS NOT NULL"), "paid_through")
                .orderBy("paid_through", "DESC").addOrderBy("subscription.subscriptionId", "ASC")
                .getRawAndEntities();
            return entities.map(({ subscriptionId, initialOrderNo, product, mode, status, nextChargeAt, cancelEffectiveAt }, index) => ({
                subscriptionId, initialOrderNo, mode, status, nextChargeAt, cancelEffectiveAt, paidThrough: raw[index].paid_through,
                product: { name: product.name, productCode: product.productCode, purchaseType: product.purchaseType,
                    billingInterval: product.billingInterval, subscriptionGroup: product.subscriptionGroup ?? null },
            })).filter(item => !subscriptionGroup || item.product.subscriptionGroup === subscriptionGroup);
        });
    }

    get(appKey: string, subscriptionId: string, buyer?: Buyer): Promise<SubscriptionView> {
        return this.readView(appKey, subscriptionId, buyer);
    }

    getAdmin(appKey: string, subscriptionId: string): Promise<AdminSubscriptionView> {
        return this.readView(appKey, subscriptionId, undefined, true);
    }

    private readView(appKey: string, subscriptionId: string, buyer?: Buyer, admin = false): Promise<AdminSubscriptionView> {
        return this.db.snapshot(async manager => {
            const subscription = await this.requireSubscription(manager, appKey, subscriptionId, buyer);
            const periods = await manager.find(CommerceBillingPeriod, { where: { subscriptionId }, order: { startsAt: "ASC" } });
            const latestPaid = [...periods].reverse().find(period => period.paidAt);
            const { realmKey, userId, revision, ...view } = subscription;
            const result: AdminSubscriptionView = { ...view, buyer: { realmKey, userId }, paidThrough: latestPaid?.endsAt ?? null, periods };
            if (buyer) result.product = { ...result.product, extensions: buyerCommerceExtensions(result.product.extensions) };
            if (admin && !view.cancelEffectiveAt && view.status !== "canceled") {
                const requested = await manager.findOne(CommerceEvent,
                    { orderNo: view.initialOrderNo, type: "subscription_cancel_requested" }, { select: ["id"] });
                if (requested) result.cancellationPending = true;
            }
            return result;
        });
    }

    async sync(appKey: string, subscriptionId: string, expectedRenewal?: { transactionId: string; completed: boolean }): Promise<SubscriptionView> {
        const subscription = await this.db.read(manager => this.requireSubscription(manager, appKey, subscriptionId));
        const { provider, originalPayment } = await this.provider(subscription);
        const binding = subscriptionBinding(subscription);
        try {
            const snapshot = await provider.getSubscription(binding, originalPayment);
            subscriptionState(binding, snapshot);
            const transactions = await provider.listRenewals(binding, originalPayment);
            for (const transaction of transactions) {
                const { orderNo, paid } = await this.db.transaction(async manager => {
                    const current = await this.requireSubscription(manager, appKey, subscriptionId, undefined, true);
                    return this.syncTransaction(manager, current, transaction);
                });
                // Delivery is after the commit, and the fulfillment service claims a pending task once.
                if (paid) await this.fulfillment.deliver(appKey, orderNo);
            }
            await this.mergeSnapshot(subscription, snapshot);
            if (expectedRenewal && !transactions.some(transaction => transaction.externalTransactionId === expectedRenewal.transactionId &&
                transaction.attempts.some(attempt => attempt.status === "succeeded" || !expectedRenewal.completed && attempt.status === "failed"))) {
                throw new ServiceUnavailableException("Renewal payment attempt is not available for verification");
            }
        } catch (error) {
            const conflict = isUniqueViolation(error) ? new ConflictException("Provider transaction binding already exists") : error;
            if (conflict instanceof ConflictException) {
                await this.db.transaction(manager => this.events.record({ orderNo: subscription.initialOrderNo,
                    eventType: "subscription_evidence_rejected", success: false, reason: conflict.message }, manager));
            }
            throw conflict;
        }
        return this.get(appKey, subscriptionId);
    }

    async cancel(appKey: string, subscriptionId: string, buyer?: Buyer): Promise<SubscriptionView> {
        const subscription = await this.db.read(manager => this.requireSubscription(manager, appKey, subscriptionId, buyer));
        if (subscription.cancelEffectiveAt || subscription.status === "canceled") return this.get(appKey, subscriptionId, buyer);
        const { provider, originalPayment } = await this.provider(subscription);
        const binding = subscriptionBinding(subscription);
        let snapshot: ProviderSubscription;
        try {
            snapshot = await provider.cancelAtPeriodEnd(binding, originalPayment);
        } catch (error) {
            // The provider might have accepted the original request before the response was lost.
            snapshot = await provider.getSubscription(binding, originalPayment);
            if (!snapshot.cancelEffectiveAt && snapshot.status !== "canceled") throw error;
        }
        if (!snapshot.cancelEffectiveAt && snapshot.status !== "canceled") {
            throw new ConflictException("Provider has not confirmed cancellation");
        }
        await this.mergeSnapshot(subscription, snapshot);
        return this.get(appKey, subscriptionId, buyer);
    }

    async adminCancel(appKey: string, subscriptionId: string, actor: string, reason: string) {
        const before = await this.get(appKey, subscriptionId);
        if (before.cancelEffectiveAt || before.status === "canceled") return { status: "confirmed", subscription: before };
        await this.db.transaction(manager => this.events.record({ orderNo: before.initialOrderNo, eventType: "subscription_cancel_requested",
            success: true, reason: reason.trim(), actorId: actor }, manager));
        try {
            const previous = await this.sync(appKey, subscriptionId);
            const subscription = previous.cancelEffectiveAt || previous.status === "canceled" ? previous :
                await this.cancel(appKey, subscriptionId);
            if (!subscription.cancelEffectiveAt && subscription.status !== "canceled") {
                throw new ConflictException("Provider has not confirmed cancellation");
            }
            await this.db.transaction(manager => this.events.record({ orderNo: before.initialOrderNo, eventType: "subscription_cancel_confirmed",
                success: true, actorId: actor }, manager));
            return { status: "confirmed", subscription };
        } catch {
            await this.db.transaction(manager => this.events.record({ orderNo: before.initialOrderNo, eventType: "subscription_cancel_unconfirmed",
                success: false, actorId: actor }, manager));
            const subscription = await this.getAdmin(appKey, subscriptionId);
            return { status: subscription.cancellationPending ? "pending" : "confirmed", subscription };
        }
    }

    private async provider(subscription: CommerceSubscription) {
        const connection = await this.db.read(manager => requireConnection(manager, subscription.appKey, subscription.connectionId));
        const provider = await this.providers.forConnection(connection);
        if (!supportsSubscriptions(provider) || connection.mode !== subscription.mode || connection.providerCode !== subscription.providerCode) {
            throw new ConflictException("Subscription provider connection unavailable");
        }
        const originalPayment = subscription.providerCode === "paddle" ? await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, subscription.appKey, subscription.initialOrderNo, subscriptionBinding(subscription).buyer);
            const quote = order.quoteId && await manager.findOne(CommerceQuote, { appKey: order.appKey, quoteId: order.quoteId });
            const payment = await manager.findOne(CommercePayment, { appKey: order.appKey, orderNo: order.orderNo, status: "succeeded" });
            if (!quote || !payment || quote.snapshot.connection.accountId !== connection.accountId ||
                payment.providerCode !== connection.providerCode || payment.mode !== connection.mode) {
                throw new ConflictException("Original subscription payment is unavailable");
            }
            return paymentRequest(order, payment, quote);
        }) : undefined;
        return { provider, originalPayment };
    }

    private async requireSubscription(manager: EntityManager, appKey: string, subscriptionId: string, buyer?: Buyer, lock = false) {
        const subscription = await manager.findOne(CommerceSubscription, { appKey, subscriptionId },
            lock && manager.connection.options.type !== "better-sqlite3" ? { lock: { mode: "pessimistic_write" } } : undefined);
        if (!subscription || (buyer && (buyer.realmKey !== subscription.realmKey || buyer.userId !== subscription.userId))) {
            throw new NotFoundException("Subscription not found");
        }
        return subscription;
    }

    private async mergeSnapshot(subscription: CommerceSubscription, snapshot: ProviderSubscription) {
        const state = subscriptionState(subscriptionBinding(subscription), snapshot);
        await this.db.transaction(async manager => {
            const current = await this.requireSubscription(manager, subscription.appKey, subscription.subscriptionId, undefined, true);
            if (state.revision <= current.revision) return;
            await manager.update(CommerceSubscription, current.subscriptionId, state);
            await this.events.record({ orderNo: current.initialOrderNo, eventType: "subscription_state_synced", success: true }, manager);
        });
    }

    private async syncTransaction(manager: EntityManager, subscription: CommerceSubscription, transaction: ProviderSubscriptionTransaction) {
        const { externalTransactionId, startsAt, endsAt, attempts } = verifyTransaction(subscription, transaction, "renewal");
        const { connectionId, subscriptionId, appKey, realmKey, userId, product, providerCode, mode } = subscription;
        let period = await manager.findOne(CommerceBillingPeriod, { connectionId, externalTransactionId });
        let order: CommerceOrder;
        if (period) {
            if (period.subscriptionId !== subscriptionId || period.startsAt !== startsAt || period.endsAt !== endsAt) {
                throw new ConflictException("Provider transaction is already bound to a different billing period");
            }
            order = await requireOrder(manager, appKey, period.orderNo, { realmKey, userId });
            if (order.kind !== "subscription_renewal") throw new ConflictException("Provider transaction belongs to the first order");
            if (order.product.amountMinor !== transaction.amountMinor) throw new ConflictException("Renewal transaction amount changed");
        } else {
            const overlaps = await manager.createQueryBuilder(CommerceBillingPeriod, "period")
                .where("period.subscriptionId = :subscriptionId", { subscriptionId })
                .andWhere("period.startsAt < :endsAt AND period.endsAt > :startsAt", { startsAt, endsAt }).getOne();
            const initial = await manager.findOne(CommerceBillingPeriod, { orderNo: subscription.initialOrderNo });
            if (overlaps || !initial || startsAt < initial.endsAt) {
                throw new ConflictException("Provider transaction conflicts with an existing billing period");
            }
            const requestId = "renewal:" + createHash("sha256").update(JSON.stringify([connectionId, externalTransactionId])).digest("hex");
            order = { orderNo: randomUUID(), requestId, appKey, realmKey, userId,
                product: { ...product, amountMinor: transaction.amountMinor }, providerCode, connectionId, mode,
                quoteId: null,
                kind: "subscription_renewal", status: "pending", createdAt: new Date().toISOString(), paidAt: null };
            period = { periodId: randomUUID(), orderNo: order.orderNo, subscriptionId, connectionId, externalTransactionId,
                startsAt, endsAt, paidAt: null };
            await manager.insert(CommerceOrder, order);
            await manager.insert(CommerceBillingPeriod, period);
            await this.events.record({ orderNo: order.orderNo, eventType: "renewal_order_created", success: true }, manager);
        }

        const { orderNo } = order;
        const history = await manager.find(CommercePayment, { where: { orderNo }, order: { attempt: "ASC" } });
        const byReference = new Map(history.map(payment => [payment.externalAttemptId, payment]));
        const successful = history.find(payment => payment.status === "succeeded");
        let sequence = history[history.length - 1]?.attempt ?? 0;
        for (const { externalAttemptId, status, paidAt } of attempts) {
            const existing = byReference.get(externalAttemptId);
            if (status === "succeeded" && successful &&
                (successful.externalAttemptId !== externalAttemptId || order.paidAt !== paidAt)) {
                throw new ConflictException("Provider transaction already has a different confirmed payment");
            }
            if (existing && existing.status !== "pending") {
                if (existing.status === "failed" && status === "succeeded") {
                    throw new ConflictException("Provider changed a definitive failed attempt");
                }
                continue;
            }
            if (existing?.status === status) continue;

            const paymentId = existing?.paymentId ?? randomUUID();
            const slot = status === "succeeded" ? SUCCESSFUL_PAYMENT_SLOT : null;
            const payment: CommercePayment = { paymentId, orderNo, appKey, source: paymentId, attempt: existing?.attempt ?? ++sequence,
                externalRef: externalTransactionId, externalAttemptId, status, slot, providerCode, mode,
                amountMinor: order.product.amountMinor, currency: order.product.currency };
            if (existing) await manager.update(CommercePayment, paymentId, { status, slot });
            else await manager.insert(CommercePayment, payment);
            if (status === "succeeded" && paidAt) {
                await settlePayment(manager, this.events, order, payment, paidAt);
                await manager.update(CommerceBillingPeriod, period.periodId, { paidAt });
                period.paidAt = paidAt;
            } else {
                await this.events.record({ orderNo, paymentId, eventType: status === "failed" ? "payment_failed" : "payment_pending",
                    success: false }, manager);
            }
        }
        return { orderNo, paid: period.paidAt !== null };
    }
}
