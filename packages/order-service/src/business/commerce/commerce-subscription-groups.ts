import { ConflictException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { CommerceBuyerError } from "./commerce-buyer-error";
import type { EntityManager } from "typeorm";
import { CommerceBillingPeriod, CommerceOrder, CommercePayment, CommerceQuote, CommerceSubscription,
    CommerceSubscriptionGroupSlot } from "./commerce.entity";

function groupKey(order: CommerceOrder) {
    return createHash("sha256").update(JSON.stringify([
        order.appKey, order.realmKey, order.userId, order.product.subscriptionGroup,
    ])).digest("hex");
}

function rowLock(manager: EntityManager) {
    return manager.connection.options.type === "better-sqlite3" ? undefined : { lock: { mode: "pessimistic_write" as const } };
}

function lockSlot(manager: EntityManager, key: string) {
    return manager.findOne(CommerceSubscriptionGroupSlot, { key }, rowLock(manager));
}

export async function requireSubscriptionGroupOrder(manager: EntityManager, order: CommerceOrder) {
    if (!order.product.subscriptionGroup) return;
    const slot = await lockSlot(manager, groupKey(order));
    if (slot?.orderNo !== order.orderNo) throw new ConflictException("Subscription group is reserved by another order");
}

export async function canReplace(manager: EntityManager, orderNo: string) {
    const order = await manager.findOneOrFail(CommerceOrder, { orderNo });
    if (order.status === "paid") {
        const subscription = await manager.findOne(CommerceSubscription, { initialOrderNo: orderNo }, rowLock(manager));
        if (subscription?.status !== "canceled") return false;
        const paidQuery = manager.createQueryBuilder(CommerceBillingPeriod, "period")
            .where("period.subscription_id = :id AND period.paid_at IS NOT NULL", { id: subscription.subscriptionId })
            .orderBy("period.endsAt", "DESC");
        if (rowLock(manager)) paidQuery.setLock("pessimistic_write");
        const paid = await paidQuery.getOne();
        return (!subscription.cancelEffectiveAt || Date.parse(subscription.cancelEffectiveAt) <= Date.now()) &&
            (!paid || Date.parse(paid.endsAt) <= Date.now());
    }
    const quote = order.quoteId && await manager.findOne(CommerceQuote, { quoteId: order.quoteId }, rowLock(manager));
    if (!quote || Date.parse(quote.snapshot.expiresAt) > Date.now()) return false;
    const unsettled = await manager.findOne(CommercePayment, { orderNo, status: "pending" }, rowLock(manager));
    const captured = await manager.findOne(CommercePayment, { orderNo, status: "succeeded" }, rowLock(manager));
    return !unsettled && !captured;
}

export async function reserveSubscriptionGroup(manager: EntityManager, order: CommerceOrder) {
    if (!order.product.subscriptionGroup) return;
    const key = groupKey(order);
    await manager.createQueryBuilder().insert().into(CommerceSubscriptionGroupSlot)
        .values({ key, orderNo: order.orderNo }).orIgnore().execute();
    const slot = await lockSlot(manager, key);
    if (!slot) throw new ConflictException("Subscription group reservation is unavailable");
    if (slot.orderNo === order.orderNo) return;
    if (!await canReplace(manager, slot.orderNo)) {
        throw new CommerceBuyerError("subscription_group_occupied", "A subscription or checkout in this group already exists");
    }
    await manager.update(CommerceSubscriptionGroupSlot, { key }, { orderNo: order.orderNo });
}
