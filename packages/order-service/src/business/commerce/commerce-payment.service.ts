import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import type { Buyer, CheckoutConfirmation, ConnectionRef, PaymentProvider, PaymentRequest, PaymentResult } from "@mosaic-base/commerce-contract";
import { isMoney, supportsSubscriptions } from "@mosaic-base/commerce-contract";
import { IsNull, type EntityManager } from "typeorm";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { canSellInEnvironment, CommerceChannelsService, requireConnection } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CommerceAppRecord, CommerceChannelBinding, CommerceOrder, CommercePayment, CommerceProduct, CommerceProviderConnection,
    CommerceProviderTransaction, CommerceQuote } from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { requireSubscriptionGroupOrder } from "./commerce-subscription-groups";
import { CommerceOrderService, paymentView, requireOrder } from "./commerce-order.service";
import { bindInitialSubscription } from "./commerce-subscription-evidence";
import { currencyAllowed, matchesQuotedProduct } from "./commerce-markets";
import { settlePayment, SUCCESSFUL_PAYMENT_SLOT } from "./commerce-settlement";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

const FIRST_ATTEMPT = "initial";
const PENDING_SLOT = 1;

function paymentRequest(order: CommerceOrder, payment: CommercePayment, accepted?: CommerceQuote): PaymentRequest {
    const { appKey, paymentId, orderNo, amountMinor, currency, providerCode, mode, attempt } = payment;
    return { appKey, paymentId, orderNo, amountMinor, currency, providerCode, mode, attempt,
        productCode: order.product.productCode, buyer: { realmKey: order.realmKey, userId: order.userId },
        ...(order.product.billingInterval ? { billingInterval: order.product.billingInterval } : {}),
        ...(accepted ? { quote: accepted.snapshot, billing: accepted.billing ?? undefined } : {}),
        ...(payment.externalRef ? { externalRef: payment.externalRef } : {}),
        ...(payment.providerCreationStartedAt ? { providerCreationStartedAt: payment.providerCreationStartedAt } : {}),
        ...(payment.providerCheckoutIdentity ? { providerCheckoutIdentity: payment.providerCheckoutIdentity } : {}) };
}

interface Reservation {
    request: PaymentRequest;
    provider: PaymentProvider;
    connection: CommerceProviderConnection;
    existing: boolean;
    canCheckout: boolean;
}

@Injectable()
export class CommercePaymentService {
    constructor(private readonly db: CommerceDatabase, private readonly registry: PaymentProviderRegistry,
        private readonly events: OrderEventService, private readonly orders: CommerceOrderService,
        private readonly fulfillment: CommerceFulfillmentService, private readonly channels: CommerceChannelsService) {}

    async pay(appKey: string, orderNo: string, buyer: Buyer, retryOf?: string): Promise<CheckoutConfirmation> {
        let reservation: Reservation | null;
        try {
            reservation = await this.reserve(appKey, orderNo, buyer, retryOf);
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            reservation = await this.reserve(appKey, orderNo, buyer, retryOf);
        }

        let checkout: PaymentResult["checkout"];
        if (reservation) {
            const { provider, request, connection, existing, canCheckout } = reservation;
            let result: PaymentResult;
            try {
                result = provider instanceof PaddlePaymentProvider
                    ? await this.payPaddle(reservation, provider)
                    : existing ? await provider.query(request) : await provider.pay(request);
                const resumeAutomatic = result.checkout?.type === "mock" && result.checkout.execution === "automatic";
                if (existing && canCheckout && request.mode === "mock" && result.status === "pending" &&
                    (resumeAutomatic || (!request.externalRef && !result.externalRef))) {
                    result = await provider.pay(request);
                }
            } catch (error) {
                await this.db.transaction(manager => this.events.record({ orderNo, paymentId: request.paymentId,
                    eventType: "payment_unconfirmed", success: false, reason: "Provider result unavailable" }, manager));
                throw error;
            }
            await this.confirm(request.paymentId, result);
            checkout = provider instanceof PaddlePaymentProvider && canCheckout && provider.checkoutAction(connection, result)
                ? await this.paddleRedirect(connection, request)
                : result.checkout;
        }
        const order = await this.orderAfterPayment(appKey, orderNo, buyer);
        if (checkout && (checkout.type === "browser-mf" || checkout.type === "redirect" || checkout.type === "mock" && checkout.execution === "manual") &&
            order.payment?.paymentId === checkout.paymentId &&
            order.payment.status === "pending" && order.verification !== "review" &&
            (checkout.type !== "browser-mf" || (order.quote?.connection.capability?.capabilityId === checkout.capabilityId &&
                order.quote.connection.capability.contractMajor === checkout.contractMajor && order.quote.connection.capability.scope === checkout.scope)) &&
            await this.checkoutAllowed(appKey, orderNo, buyer, checkout.paymentId, checkout.type === "redirect" ? checkout.origin : undefined)) {
            return { ...order, checkout };
        }
        return order;
    }

    private async payPaddle({ request, connection, canCheckout }: Reservation, provider: PaddlePaymentProvider) {
        if (!canCheckout || request.externalRef || request.providerCreationStartedAt) return provider.query(request);
        const url = await this.paddleOrderUrl(connection, request.orderNo);
        if (!url) throw new ConflictException("Paddle requires a trusted Commerce shop");
        await provider.validateSales(connection);
        const prepared = await provider.preparePayment(request, url.href);
        const claimed = await this.db.transaction(async manager => {
            const order = await requireOrder(manager, request.appKey, request.orderNo, request.buyer);
            const accepted = await this.originalQuote(manager, order);
            const current = await this.originalConnection(manager, accepted);
            if (order.status !== "pending" || current.checkoutOrigin !== connection.checkoutOrigin ||
                !(await this.quoteAvailable(manager, accepted, current))) return false;
            const result = await manager.update(CommercePayment, { paymentId: request.paymentId, status: "pending",
                externalRef: IsNull(), providerCreationStartedAt: IsNull() },
            { providerCreationStartedAt: new Date().toISOString(), providerCheckoutIdentity: prepared.identity });
            return !!result.affected;
        });
        // A lost response leaves the original attempt reserved. The retry path only reads Paddle.
        return claimed ? prepared.submit() : provider.query(request);
    }

    private async paddleOrderUrl(connection: CommerceProviderConnection, orderNo: string) {
        const app = await this.db.read(manager => manager.findOne(CommerceAppRecord, { appKey: connection.appKey }));
        if (!app?.shopPath || app.publicOrigin !== connection.checkoutOrigin || !app.publicOrigin.startsWith("https://")) return;
        const url = new URL(`${app.shopPath}/orders/${encodeURIComponent(orderNo)}`, app.publicOrigin);
        if (url.origin !== app.publicOrigin) return;
        url.searchParams.set("app", connection.appKey);
        return url;
    }

    private async paddleRedirect(connection: CommerceProviderConnection, request: PaymentRequest) {
        const url = await this.paddleOrderUrl(connection, request.orderNo);
        if (!url || !request.quote) return;
        url.searchParams.set("paddleCheckout", request.paymentId);
        return { type: "redirect" as const, paymentId: request.paymentId, origin: url.origin,
            expiresAt: request.quote.expiresAt, url: url.href };
    }

    async paddleCheckout(appKey: string, orderNo: string, paymentId: string, buyer: Buyer) {
        const { request, connection } = await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { appKey, orderNo, paymentId });
            if (!payment?.externalRef || payment.status !== "pending" || payment.verification === "review") {
                throw new NotFoundException("Checkout not found");
            }
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if (connection.mode !== "sandbox" || !(await this.quoteAvailable(manager, accepted, connection))) {
                throw new ConflictException("Checkout is no longer available");
            }
            return { request: paymentRequest(order, payment, accepted), connection };
        });
        const provider = await this.registry.forConnection(connection);
        if (!(provider instanceof PaddlePaymentProvider) || !(await this.paddleOrderUrl(connection, orderNo))) {
            throw new NotFoundException("Checkout not found");
        }
        await provider.validateSales(connection);
        const result = await provider.query(request);
        await this.confirm(paymentId, result);
        const action = provider.checkoutAction(connection, result);
        if (!action || !(await this.checkoutAllowed(appKey, orderNo, buyer, paymentId, action.origin, action.transactionId))) {
            throw new ConflictException("Checkout is no longer available");
        }
        return action;
    }

    async checkout(appKey: string, orderNo: string, paymentId: string, buyer: Buyer, close = false): Promise<CheckoutConfirmation> {
        const attempt = await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { appKey, orderNo, paymentId });
            if (!payment || !payment.externalRef || payment.mode !== "mock") throw new NotFoundException("Checkout not found");
            if (payment.status !== "pending") return null;
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if (!close && !(await this.quoteAvailable(manager, accepted, connection))) {
                throw new ConflictException("Checkout is no longer available");
            }
            return paymentRequest(order, payment, accepted);
        });
        if (attempt) {
            const provider = await this.registry.forConnection(attempt.quote!.connection);
            const operation = close ? provider.closeCheckout : provider.completeCheckout;
            if (!operation) throw new ConflictException("Checkout operation is unavailable");
            await operation.call(provider, attempt);
            await this.confirm(paymentId, await provider.query(attempt));
        }
        return this.orderAfterPayment(appKey, orderNo, buyer);
    }

    async reconcile(appKey: string, orderNo: string, scope?: { connectionId: string; paymentId: string; externalRef?: string }): Promise<"verified" | "unlinked" | "rejected"> {
        const attempt = await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo);
            if (order.kind === "subscription_renewal") return "rejected" as const;
            const payment = scope ? await manager.findOne(CommercePayment, { appKey, orderNo, paymentId: scope.paymentId }) :
                await manager.findOne(CommercePayment, { where: { appKey, orderNo }, order: { attempt: "DESC" } });
            if (!payment) {
                return "unlinked" as const;
            }
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if (scope && connection.connectionId !== scope.connectionId) return "rejected" as const;
            if (scope?.externalRef && payment.externalRef && scope.externalRef !== payment.externalRef) {
                return "rejected" as const;
            }
            return paymentRequest(order, payment, accepted);
        });
        if (typeof attempt === "string") return attempt;
        const provider = await this.registry.forConnection(attempt.quote!.connection);
        const candidate = provider instanceof PaddlePaymentProvider && attempt.providerCreationStartedAt &&
            attempt.providerCheckoutIdentity && !attempt.externalRef ? scope?.externalRef : undefined;
        const result = await provider.query(candidate ? { ...attempt, externalRef: candidate } : attempt);
        if (scope?.externalRef && scope.externalRef !== result.externalRef) throw new ServiceUnavailableException("Event transaction is not yet verified");
        await this.confirm(attempt.paymentId, result);
        await this.orderAfterPayment(appKey, orderNo, attempt.buyer);
        return "verified";
    }

    private async orderAfterPayment(appKey: string, orderNo: string, buyer: Buyer) {
        const order = await this.orders.get(appKey, orderNo, buyer);
        if (order.fulfillment?.status === "pending") {
            const fulfillment = await this.fulfillment.deliver(appKey, orderNo);
            return { ...order, fulfillment };
        }
        return order;
    }

    private checkoutAllowed(appKey: string, orderNo: string, buyer: Buyer, paymentId: string, redirectOrigin?: string, releasedRef?: string) {
        const check = async (manager: EntityManager) => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { orderNo, paymentId, status: "pending" });
            if (!payment || !payment.externalRef || payment.verification === "review") return false;
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if ((redirectOrigin && connection.checkoutOrigin !== redirectOrigin) ||
                !(await this.quoteAvailable(manager, accepted, connection))) return false;
            if (!releasedRef) return true;
            if (payment.externalRef !== releasedRef) return false;
            // Retain the first release time so an earlier capture can never be confirmed on a later replay.
            const release = await manager.createQueryBuilder().update(CommercePayment)
                .set({ providerCheckoutReleasedAt: () => "COALESCE(provider_checkout_released_at, :releasedAt)" })
                .where("payment_id = :paymentId AND status = :status AND external_ref = :releasedRef", {
                    paymentId, status: "pending", releasedRef,
                })
                .andWhere("(verification IS NULL OR verification <> :review)", { review: "review" })
                .setParameter("releasedAt", new Date().toISOString()).execute();
            return !!release.affected;
        };
        return releasedRef ? this.db.transaction(check) : this.db.snapshot(check);
    }

    private async originalQuote(manager: EntityManager, order: CommerceOrder) {
        const quote = order.quoteId && await manager.findOne(CommerceQuote, { appKey: order.appKey, quoteId: order.quoteId });
        if (!quote) throw new ConflictException("Order has no accepted quote");
        return quote;
    }

    private async originalConnection(manager: EntityManager, accepted: CommerceQuote) {
        const { snapshot } = accepted;
        const connection = await requireConnection(manager, accepted.appKey, snapshot.connection.connectionId);
        if (connection.providerCode !== snapshot.providerCode || connection.mode !== snapshot.mode ||
            (connection.accountId ?? undefined) !== snapshot.connection.accountId ||
            JSON.stringify(connection.capability ?? null) !== JSON.stringify(snapshot.connection.capability ?? null)) {
            throw new ConflictException("Payment connection does not match the accepted quote");
        }
        return connection;
    }

    private async quoteAvailable(manager: EntityManager, accepted: CommerceQuote, connection: CommerceProviderConnection) {
        const { snapshot, appKey } = accepted;
        if (!connection.salesEnabled || !canSellInEnvironment(connection.mode) || Date.parse(snapshot.expiresAt) <= Date.now()) return false;
        const app = await manager.findOne(CommerceAppRecord, { appKey });
        if (app && (!app.salesEnabled || !currencyAllowed(app, snapshot.currency))) return false;
        const current = await this.channels.assertSalesRelease(connection).then(() => true, () => false);
        if (!current) return false;
        if (accepted.externalPurchase) {
            return accepted.externalPurchase.salesRevision === connection.salesRevision && this.orders.externalDraftAuthorized(accepted, manager);
        }
        const binding = await manager.findOne(CommerceChannelBinding, { appKey, bindingId: snapshot.bindingId, enabled: true });
        const product = await manager.findOne(CommerceProduct, { appKey, productCode: snapshot.productCode, status: "active" });
        return binding?.version === snapshot.bindingVersion && binding.connectionId === connection.connectionId &&
            !!product && matchesQuotedProduct(product, accepted);
    }

    async getPayment(appKey: string, orderNo: string, paymentId: string) {
        return this.db.read(async manager => {
            await requireOrder(manager, appKey, orderNo);
            const payment = await manager.findOne(CommercePayment, { appKey, orderNo, paymentId });
            if (!payment) throw new NotFoundException("Payment not found");
            return paymentView(payment);
        });
    }

    private reserve(appKey: string, orderNo: string, buyer: Buyer, retryOf?: string): Promise<Reservation | null> {
        return this.db.transaction(async manager => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            if (order.kind === "subscription_renewal") throw new ConflictException("Only the provider can pay a renewal order");
            if (order.status === "paid") return null;
            await requireSubscriptionGroupOrder(manager, order);
            const latest = await manager.findOne(CommercePayment, { where: { orderNo }, order: { attempt: "DESC" } });
            if (retryOf) {
                const successor = await manager.findOne(CommercePayment, { orderNo, source: retryOf });
                if (successor?.status === "failed") return null;
                if (!successor && (latest?.status !== "failed" || latest.paymentId !== retryOf)) {
                    throw new ConflictException("Retry requires the latest failed payment ID");
                }
            } else if (latest?.status === "failed") return null;

            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            const provider = await this.registry.forConnection(connection);
            const canCheckout = await this.quoteAvailable(manager, accepted, connection);
            if (latest?.status === "pending") {
                return { request: paymentRequest(order, latest, accepted), provider, connection, existing: true, canCheckout };
            }
            if (!canCheckout) throw new ConflictException("Accepted quote is no longer available");

            const payment: CommercePayment = {
                paymentId: randomUUID(), orderNo, appKey, source: retryOf ?? FIRST_ATTEMPT, attempt: (latest?.attempt ?? 0) + 1,
                providerCode: order.providerCode, mode: connection.mode, status: "pending", slot: PENDING_SLOT,
                amountMinor: order.product.amountMinor, currency: order.product.currency, externalRef: null,
                externalAttemptId: null,
            };
            await manager.insert(CommercePayment, payment);
            await this.events.record({ orderNo, paymentId: payment.paymentId, eventType: "payment_requested", success: true }, manager);
            return { request: paymentRequest(order, payment, accepted), provider, connection, existing: false, canCheckout };
        });
    }

    async confirm(paymentId: string, result: PaymentResult): Promise<void> {
        let outcome = await this.applyResult(paymentId, result);
        if (outcome === "concurrent") outcome = await this.applyResult(paymentId, result);
        if (outcome !== "accepted") throw new ConflictException("Payment evidence conflicts with the stored payment");
    }

    private applyResult(paymentId: string, result: PaymentResult): Promise<"accepted" | "rejected" | "concurrent"> {
        return this.db.transaction(async manager => {
            const payment = await manager.findOne(CommercePayment, { paymentId },
                manager.connection.options.type === "better-sqlite3" ? undefined : { lock: { mode: "pessimistic_write" } });
            if (!payment) throw new NotFoundException("Payment not found");
            const order = await requireOrder(manager, payment.appKey, payment.orderNo);
            const accepted = order.quoteId ? await manager.findOne(CommerceQuote, { appKey: order.appKey, quoteId: order.quoteId }) : undefined;
            const expected = paymentRequest(order, payment, accepted);
            const matches = result.paymentId === expected.paymentId && result.appKey === expected.appKey &&
                result.orderNo === expected.orderNo && result.providerCode === expected.providerCode && result.mode === expected.mode &&
                result.buyer?.realmKey === expected.buyer.realmKey && result.buyer?.userId === expected.buyer.userId &&
                result.productCode === expected.productCode && result.attempt === expected.attempt &&
                result.billingInterval === expected.billingInterval &&
                result.quote?.quoteId === expected.quote?.quoteId &&
                result.quote?.connection.connectionId === expected.quote?.connection.connectionId &&
                result.quote?.connection.accountId === expected.quote?.connection.accountId &&
                result.amountMinor === expected.amountMinor && result.currency === expected.currency &&
                result.amountMinor === order.product.amountMinor && result.currency === order.product.currency &&
                ["pending", "succeeded", "failed"].includes(result.status) &&
                (result.externalRef === undefined || (typeof result.externalRef === "string" &&
                    result.externalRef.length > 0 && result.externalRef.length <= 192)) &&
                (!payment.externalRef || !result.externalRef || payment.externalRef === result.externalRef);
            const terminalConflict = payment.status !== "pending" && result.status !== "pending" && payment.status !== result.status;
            if (!matches || terminalConflict) {
                await this.events.record({ orderNo: order.orderNo, paymentId, eventType: "payment_rejected",
                    success: false, reason: "Payment result does not match the stored payment" }, manager);
                return "rejected";
            }
            if (payment.status !== "pending") {
                await this.events.record({ orderNo: order.orderNo, paymentId, eventType: "payment_duplicate", success: true }, manager);
                return "accepted";
            }

            // A concurrent result must not replace a reference already saved by another update.
            const externalRef = payment.externalRef ?? result.externalRef ?? null;
            let status = result.status;
            let paidAt = new Date().toISOString();
            let externalAttemptId: string | null = null;
            const evidence = result.evidence;
            const connection = accepted?.snapshot.connection;
            const claimed = !externalRef || !!(connection && await this.claimTransaction(manager, connection, externalRef, paymentId));
            const usableReceipt = !!(evidence && externalRef && evidence.externalTransactionId === externalRef &&
                isMoney(evidence) && typeof evidence.providerStatus === "string" && evidence.providerStatus.length <= 40 &&
                ["pending", "captured", "failed"].includes(evidence.state));
            const captured = usableReceipt && evidence!.state === "captured" && typeof evidence!.capturedAt === "string" &&
                Number.isFinite(Date.parse(evidence!.capturedAt)) && typeof evidence!.externalAttemptId === "string" &&
                /^[a-zA-Z0-9_:-]{1,192}$/.test(evidence!.externalAttemptId);
            const prematureCapture = payment.providerCode === "paddle" && captured &&
                (!payment.providerCheckoutReleasedAt || Date.parse(evidence!.capturedAt!) < Date.parse(payment.providerCheckoutReleasedAt));
            if (result.verification === "review" || prematureCapture || !claimed || (evidence && (!usableReceipt || evidence.amountMinor !== payment.amountMinor || evidence.currency !== payment.currency)) ||
                (status === "succeeded" && !captured) || (status === "failed" && externalRef && evidence?.state !== "failed")) {
                await manager.update(CommercePayment, { paymentId, status: "pending" }, { verification: "review",
                    ...(claimed && usableReceipt ? { externalRef, receiptEvidence: evidence } : {}) });
                await this.events.record({ orderNo: order.orderNo, paymentId, eventType: "payment_rejected",
                    success: false, reason: "Provider transaction or capture does not match the accepted order" }, manager);
                return "rejected";
            }
            if (payment.verification === "review") {
                if (captured) await manager.update(CommercePayment, { paymentId }, { externalRef, receiptEvidence: evidence });
                await this.events.record({ orderNo: order.orderNo, paymentId, eventType: "payment_unconfirmed",
                    success: false, reason: "Payment requires operator review" }, manager);
                return "rejected";
            }
            if (captured) {
                paidAt = new Date(evidence!.capturedAt!).toISOString();
                externalAttemptId = evidence!.externalAttemptId;
            }
            if (order.kind === "subscription_initial" && status === "succeeded") {
                if (!result.initialSubscription || !externalRef) {
                    status = "pending";
                } else {
                    if (!accepted) throw new ConflictException("Subscription purchase has no accepted quote");
                    const provider = await this.registry.forConnection(accepted.snapshot.connection);
                    if (!supportsSubscriptions(provider) || !(provider.modes ?? [provider.mode]).includes(payment.mode)) {
                        throw new ConflictException("Subscription provider connection unavailable");
                    }
                    ({ paidAt, externalAttemptId } = await bindInitialSubscription(manager, order, payment,
                        accepted.snapshot.connection.connectionId, externalRef, result.initialSubscription));
                }
            }
            const condition = manager.createQueryBuilder().update(CommercePayment)
                .set({ status, externalRef, externalAttemptId,
                    verification: status === "succeeded" ? "confirmed" : "pending",
                    receiptEvidence: usableReceipt ? evidence : payment.receiptEvidence,
                    slot: status === "pending" ? PENDING_SLOT : status === "succeeded" ? SUCCESSFUL_PAYMENT_SLOT : null })
                .where({ paymentId, status: "pending" });
            if (payment.externalRef === null) condition.andWhere("external_ref IS NULL");
            else condition.andWhere("external_ref = :externalRef", { externalRef: payment.externalRef });
            if (!(await condition.execute()).affected) {
                if (externalAttemptId) throw new ConflictException("Initial payment changed during subscription confirmation");
                return "concurrent";
            }
            if (status === "succeeded") await settlePayment(manager, this.events, order, payment, paidAt);
            else await this.events.record({ orderNo: order.orderNo, paymentId,
                eventType: status === "failed" ? "payment_failed" : "payment_pending", success: false }, manager);
            return "accepted";
        });
    }

    private async claimTransaction(manager: EntityManager, connection: ConnectionRef, externalRef: string, paymentId: string) {
        const { providerCode, mode } = connection;
        const accountId = connection.accountId || (mode === "mock" ? "mock-account" : undefined);
        if (!accountId) return false;
        const key = { providerCode, mode, accountId, externalRef };
        await manager.createQueryBuilder().insert().into(CommerceProviderTransaction).values({ ...key, paymentId }).orIgnore().execute();
        const claim = await manager.findOne<CommerceProviderTransaction>(CommerceProviderTransaction, key,
            manager.connection.options.type === "better-sqlite3" ? undefined : { lock: { mode: "pessimistic_write" } });
        return claim?.paymentId === paymentId;
    }
}
