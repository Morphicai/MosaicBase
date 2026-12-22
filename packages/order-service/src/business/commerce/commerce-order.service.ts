import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { CommerceAccess } from "./commerce.access";
import { CommerceBuyerError } from "./commerce-buyer-error";
import type { Buyer, OrderVerification, PaymentView, ProductSnapshot } from "@mosaic-base/commerce-contract";
import type { EntityManager } from "typeorm";
import { OrderEventService } from "../order/services/order-event.service";
import { canSellInEnvironment, requireConnection, requireProduct } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import type { AdminOrdersQueryDto, CreateOrderDto } from "./commerce.dto";
import { CommerceAppRecord, CommerceBillingPeriod, CommerceChannelBinding, CommerceEvent, CommerceFulfillment, CommerceOrder,
    CommercePayment, CommerceQuote, CommerceRefund } from "./commerce.entity";
import { reserveSubscriptionGroup } from "./commerce-subscription-groups";
import { buyerCommerceExtensions } from "./commerce-extensions";
import { currencyAllowed, matchesQuotedProduct } from "./commerce-markets";
import { refundView } from "./commerce-refunds.service";

export async function requireOrder(manager: EntityManager, appKey: string, orderNo: string, buyer?: Buyer): Promise<CommerceOrder> {
    const order = await manager.findOne(CommerceOrder, { appKey, orderNo,
        ...(buyer ? { realmKey: buyer.realmKey, userId: buyer.userId } : {}) });
    if (!order || (buyer && (order.realmKey !== buyer.realmKey || order.userId !== buyer.userId))) {
        throw new NotFoundException("Order not found");
    }
    return order;
}

export function paymentView(payment: CommercePayment | undefined): PaymentView | null {
    if (!payment) return null;
    const { paymentId, amountMinor, currency, status, providerCode, mode, externalRef, externalAttemptId } = payment;
    return { paymentId, amountMinor, currency, status, providerCode, mode, externalRef, externalAttemptId };
}

@Injectable()
export class CommerceOrderService {
    constructor(private readonly db: CommerceDatabase, private readonly events: OrderEventService, private readonly access: CommerceAccess) {}

    async create(appKey: string, buyer: Buyer, input: CreateOrderDto): Promise<OrderVerification> {
        const requestId = createHash("sha256").update(input.requestId).digest("hex");
        const key = { appKey, realmKey: buyer.realmKey, userId: buyer.userId, requestId };
        let order: CommerceOrder;
        try {
            order = await this.db.transaction(async manager => {
                const existing = await manager.findOne<CommerceOrder>(CommerceOrder, { where: key });
                if (existing) return existing;

                const app = await manager.findOne(CommerceAppRecord, { appKey });
                if (app && !app.salesEnabled) throw new CommerceBuyerError("channel_unavailable", "Application sales are paused");
                const quote = await manager.findOne(CommerceQuote, { appKey, quoteId: input.quoteId,
                    realmKey: buyer.realmKey, userId: buyer.userId });
                if (!quote) throw new NotFoundException("Quote not found");
                const { snapshot } = quote;
                const { productCode, providerCode, amountMinor, currency, bindingId, bindingVersion } = snapshot;
                const connection = await requireConnection(manager, appKey, snapshot.connection.connectionId);
                if (!currencyAllowed(app, currency) || Date.parse(snapshot.expiresAt) <= Date.now() || !connection.salesEnabled || !canSellInEnvironment(connection.mode)) {
                    throw new CommerceBuyerError("quote_changed", "Quote changed. Confirm a new quote");
                }
                let product: ProductSnapshot;
                if (quote.externalPurchase) {
                    if (quote.externalPurchase.salesRevision !== connection.salesRevision ||
                        !(await this.externalDraftAuthorized(quote, manager))) {
                        throw new CommerceBuyerError("quote_changed", "Quote changed. Confirm a new quote");
                    }
                    product = quote.externalPurchase.product;
                } else {
                    const item = await requireProduct(manager, appKey, productCode, true);
                    const binding = await manager.findOne(CommerceChannelBinding, { appKey, productCode, bindingId, enabled: true });
                    if (item.status !== "active" || !matchesQuotedProduct(item, quote) || !binding ||
                        binding.connectionId !== connection.connectionId || binding.version !== bindingVersion) {
                        throw new CommerceBuyerError("quote_changed", "Quote changed. Confirm a new quote");
                    }
                    const { name, fulfillmentServiceKey, purchaseType, billingInterval, subscriptionGroup, extensions } = item;
                    product = { appKey, productCode, name, ...snapshot.display, amountMinor, currency, version: quote.productVersion, fulfillmentServiceKey,
                        purchaseType, billingInterval: snapshot.billingInterval ?? billingInterval, ...(subscriptionGroup && { subscriptionGroup }), ...(extensions && { extensions }) };
                }
                const created: CommerceOrder = { ...key, orderNo: randomUUID(), status: "pending", providerCode,
                    quoteId: quote.quoteId, connectionId: connection.connectionId, mode: connection.mode,
                    kind: product.purchaseType === "subscription" ? "subscription_initial" : "one_time",
                    createdAt: new Date().toISOString(), paidAt: null, product,
                    businessServiceKey: quote.externalPurchase?.businessServiceKey };
                await reserveSubscriptionGroup(manager, created);
                await manager.insert(CommerceOrder, created);
                await this.events.record({ orderNo: created.orderNo, eventType: "order_created", success: true }, manager);
                return created;
            });
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            const existing = await this.db.read(manager => manager.findOne<CommerceOrder>(CommerceOrder, { where: key }));
            if (!existing) throw new ConflictException("Quote has already been used by a different purchase");
            order = existing;
        }
        if (order.userId !== buyer.userId || order.realmKey !== buyer.realmKey || order.quoteId !== input.quoteId) {
            throw new ConflictException("Purchase request was already used for a different order");
        }
        return this.get(appKey, order.orderNo, buyer);
    }

    async externalDraftAuthorized(quote: CommerceQuote, manager: EntityManager): Promise<boolean> {
        const serviceKey = quote.externalPurchase?.businessServiceKey ?? quote.externalPurchase?.product.fulfillmentServiceKey;
        return !!serviceKey && await this.access.draftAuthorized(quote.appKey, serviceKey, quote.snapshot.pricing.source === "mosaic", manager);
    }

    async transactionDraft(appKey: string, quoteId: string, buyer: Buyer) {
        return this.db.read(async manager => {
            const draft = await manager.findOne(CommerceQuote, { appKey, quoteId, realmKey: buyer.realmKey, userId: buyer.userId });
            if (!draft?.externalPurchase) throw new NotFoundException("Transaction draft not found");
            const { name, extensions } = draft.externalPurchase.product;
            const { amountMinor, currency, subtotalMinor, taxMinor, expiresAt } = draft.snapshot;
            return { quoteId, expiresAt, name, amountMinor, currency, subtotalMinor, taxMinor,
                productExtensions: buyerCommerceExtensions(extensions),
                orderExtensions: buyerCommerceExtensions(draft.externalPurchase.extensions) };
        });
    }

    async requireBusinessOrder(appKey: string, orderNo: string, serviceKey: string) {
        const order = await this.db.read(manager => requireOrder(manager, appKey, orderNo));
        if (order.businessServiceKey && order.businessServiceKey !== serviceKey && order.product.fulfillmentServiceKey !== serviceKey) {
            throw new NotFoundException("Order not found");
        }
    }

    get(appKey: string, orderNo: string, buyer?: Buyer): Promise<OrderVerification> {
        return this.db.snapshot(async manager => {
            const view = await this.view(manager, await requireOrder(manager, appKey, orderNo, buyer));
            if (buyer) {
                view.product = { ...view.product, extensions: buyerCommerceExtensions(view.product.extensions) };
                view.extensions = buyerCommerceExtensions(view.extensions);
            }
            return view;
        });
    }

    async list(appKey: string, { orderNo, from, through, status, connectionId, mode, currency, limit = 25, cursor }: AdminOrdersQueryDto) {
        const dates = [from, through];
        if (dates.some(day => day && (!Number.isFinite(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) ||
            (from && through && from > through)) throw new BadRequestException("Invalid order date range");

        const scope = createHash("sha256").update(JSON.stringify([appKey, orderNo, from, through, status, connectionId, mode, currency])).digest("hex");
        let position: { createdAt: string; orderNo: string } | undefined;
        if (cursor) {
            try {
                const value = JSON.parse(Buffer.from(cursor, "base64url").toString());
                if (value.scope !== scope || typeof value.createdAt !== "string" ||
                    !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value.createdAt) ||
                    typeof value.orderNo !== "string" || !/^[a-f0-9-]{36}$/.test(value.orderNo)) throw new Error();
                position = value;
            } catch {
                throw new BadRequestException("Invalid order page cursor");
            }
        }
        return this.db.read(async manager => {
            if (connectionId) {
                const connection = await requireConnection(manager, appKey, connectionId);
                if (mode && connection.mode !== mode) throw new BadRequestException("Connection environment does not match");
            }
            const query = manager.createQueryBuilder(CommerceOrder, "ord").where("ord.appKey = :appKey", { appKey })
                .orderBy("ord.createdAt", "DESC").addOrderBy("ord.orderNo", "DESC").take(limit + 1);
            if (orderNo) query.andWhere("ord.orderNo = :orderNo", { orderNo });
            const dialect = manager.connection.options.type;
            const snapshotField = (key: "currency" | "amountMinor") => dialect === "postgres" ? `CAST(ord.product AS jsonb)->>'${key}'` :
                dialect === "mysql" || dialect === "mariadb" ? `JSON_UNQUOTE(JSON_EXTRACT(ord.product, '$.${key}'))` :
                    `json_extract(ord.product, '$.${key}')`;
            const currencyColumn = snapshotField("currency");
            if (currency) query.andWhere(`${currencyColumn} = :currency`, { currency });
            if (status) query.andWhere("ord.status = :status", { status });
            if (mode) query.andWhere("ord.mode = :mode", { mode });
            if (connectionId) query.andWhere("ord.connectionId = :connectionId", { connectionId });
            if (from) query.andWhere("ord.createdAt >= :from", { from: from + "T00:00:00.000Z" });
            if (through) query.andWhere("ord.createdAt <= :through", { through: through + "T23:59:59.999Z" });
            const amountType = dialect === "mysql" || dialect === "mariadb" ? "DECIMAL(40,0)" : "BIGINT";
            const totals = await query.clone().select(currencyColumn, "currency")
                .addSelect(`SUM(CAST(${snapshotField("amountMinor")} AS ${amountType}))`, "amount")
                .addSelect("COUNT(*)", "count").orderBy().take(undefined)
                .groupBy(currencyColumn).getRawMany<{ currency: string; amount: string | number; count: string | number }>();
            if (position) query.andWhere("(ord.createdAt < :time OR (ord.createdAt = :time AND ord.orderNo < :no))",
                { time: position.createdAt, no: position.orderNo });
            const rows = await query.getMany();
            const more = rows.length > limit;
            const items = rows.slice(0, limit).map(({ orderNo, createdAt, paidAt, status, kind, product, mode, connectionId }) =>
                ({ orderNo, createdAt, paidAt, status, kind, product: { name: product.name, productCode: product.productCode },
                    amountMinor: product.amountMinor, currency: product.currency, mode, connectionId }));
            const last = items[items.length - 1];
            const nextCursor = more ? Buffer.from(JSON.stringify({ scope, createdAt: last.createdAt, orderNo: last.orderNo }))
                .toString("base64url") : null;
            return { items, nextCursor, totals: totals.map(row => ({ currency: row.currency, amountMinor: String(row.amount), count: Number(row.count) })) };
        });
    }

    adminDetail(appKey: string, orderNo: string) {
        return this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo);
            const task = await manager.findOne(CommerceFulfillment, { orderNo });
            return { ...await this.view(manager, order), connectionId: order.connectionId, mode: order.mode,
                deliveryPosition: task?.deliveryPosition ?? null };
        });
    }

    audit(appKey: string, orderNo: string): Promise<CommerceEvent[]> {
        return this.db.read(async manager => {
            await requireOrder(manager, appKey, orderNo);
            return manager.find(CommerceEvent, { where: { orderNo }, order: { createdAt: "ASC", id: "ASC" } });
        });
    }

    private async view(manager: EntityManager, order: CommerceOrder): Promise<OrderVerification> {
        const { appKey, orderNo, realmKey, userId, product, status, kind, createdAt, paidAt } = order;
        const payments = await manager.find(CommercePayment, { where: { orderNo }, order: { attempt: "ASC" } });
        const payment = payments.find(item => item.status === "succeeded") ?? payments[payments.length - 1];
        const period = await manager.findOne(CommerceBillingPeriod, { orderNo });
        const task = await manager.findOne(CommerceFulfillment, { orderNo });
        const refunds = await manager.find(CommerceRefund, { where: { orderNo }, order: { refundId: "ASC" } });
        const accepted = order.quoteId ? await manager.findOne(CommerceQuote, { appKey, quoteId: order.quoteId }) : undefined;
        const fulfillment = task && { status: task.status, attempts: task.attempts, error: task.error,
            receipt: task.receipt, fulfilledAt: task.fulfilledAt };
        return { appKey, orderNo, buyer: { realmKey, userId }, product, status, kind, createdAt, paidAt,
            subscriptionId: period?.subscriptionId ?? null, period: period ?? null,
            amountMinor: product.amountMinor, currency: product.currency, payment: paymentView(payment),
            payments: payments.map(item => paymentView(item)!), fulfillment: fulfillment ?? null, quote: accepted?.snapshot,
            extensions: accepted?.externalPurchase?.extensions, refunds: refunds.map(refundView),
            verification: payment?.verification ?? (status === "paid" ? "confirmed" : "pending"),
            receiptEvidence: payment?.receiptEvidence ?? null };
    }
}
