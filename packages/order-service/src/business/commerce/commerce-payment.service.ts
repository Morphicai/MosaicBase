import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import { joinPortalPath } from "@mosaic-base/common/dist/utils/portal-origin";
import { randomUUID } from "node:crypto";
import type { Buyer, CheckoutConfirmation, CheckoutExecutionMode, ConnectionRef, PaymentProvider, PaymentRequest, PaymentResult } from "@mosaic-base/commerce-contract";
import { isMoney, supportsSubscriptions } from "@mosaic-base/commerce-contract";
import { IsNull, type EntityManager } from "typeorm";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { canSellInEnvironment, CommerceChannelsService, requireConnection } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CheckoutHandoffBinding, CheckoutSource, CommerceAppRecord, CommerceChannelBinding, CommerceCheckout, CommerceOrder,
    CommercePayment, CommerceProduct, CommerceProviderConnection, CommerceProviderTransaction, CommerceQuote } from "./commerce.entity";
import { CommerceFulfillmentService } from "./commerce-fulfillment.service";
import { requireSubscriptionGroupOrder } from "./commerce-subscription-groups";
import { CommerceOrderService, paymentView, requireOrder } from "./commerce-order.service";
import { bindInitialSubscription } from "./commerce-subscription-evidence";
import { currencyAllowed, matchesQuotedProduct } from "./commerce-markets";
import { settlePayment, SUCCESSFUL_PAYMENT_SLOT } from "./commerce-settlement";
import { siteConnections } from "./commerce.access";
import { CommerceBuyerError } from "./commerce-buyer-error";
import { findApprovedExecutionOrigin, paymentExecutionOrigin } from "./commerce-checkout-claim";
import type { RecoveryFinding } from "./commerce-recovery-finding";

const FIRST_ATTEMPT = "initial";
const PENDING_SLOT = 1;

export function paymentRequest(order: CommerceOrder, payment: CommercePayment, accepted?: CommerceQuote): PaymentRequest {
    const { appKey, paymentId, orderNo, amountMinor, currency, providerCode, mode, attempt } = payment;
    return { appKey, paymentId, orderNo, amountMinor, currency, providerCode, mode, attempt,
        productCode: order.product.productCode, buyer: { realmKey: order.realmKey, userId: order.userId },
        ...(order.product.billingInterval ? { billingInterval: order.product.billingInterval } : {}),
        ...(accepted ? { quote: accepted.snapshot, billing: accepted.billing ?? undefined } : {}),
        ...(payment.externalRef ? { externalRef: payment.externalRef } : {}),
        ...(payment.checkoutEntry?.checkoutUrl ? { checkoutReturnUrl: payment.checkoutEntry.checkoutUrl } : {}),
        ...(payment.providerCreationStartedAt ? { providerCreationStartedAt: payment.providerCreationStartedAt } : {}),
        ...(payment.providerCheckoutIdentity ? { providerCheckoutIdentity: payment.providerCheckoutIdentity } : {}) };
}

type CheckoutEntry = NonNullable<CommercePayment["checkoutEntry"]>;
export interface CheckoutExecution {
    url: string;
    source: CheckoutEntry;
    handoff?: boolean;
    mode?: CheckoutExecutionMode;
    executionOrigin?: string;
    checkoutId?: string;
    checkoutUpdate?: {
        sessionId: string;
        expectedRevision?: number;
        handoff?: CheckoutHandoffBinding;
        source?: CheckoutSource;
    };
    verify(): Promise<void>;
}

interface Reservation {
    entry?: CheckoutEntry;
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

    async pay(appKey: string, orderNo: string, buyer: Buyer, retryOf?: string, site?: SiteRequestContext,
        execution?: CheckoutExecution, verifyPrimaryShop?: () => Promise<void>): Promise<CheckoutConfirmation> {
        let reservation: Reservation | null;
        try {
            reservation = await this.reserve(appKey, orderNo, buyer, retryOf, site, execution, verifyPrimaryShop);
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            reservation = await this.reserve(appKey, orderNo, buyer, retryOf, site, execution, verifyPrimaryShop);
        }

        let checkout: PaymentResult["checkout"];
        if (reservation) {
            const { provider, request, connection, existing, canCheckout } = reservation;
            if (execution?.handoff) {
                const order = await this.orders.get(appKey, orderNo, buyer);
                if (!canCheckout || order.verification === "review" || order.payment?.paymentId !== request.paymentId ||
                    order.payment.status !== "pending") return order;
                await execution.verify();
                return { ...order, checkout: { type: "redirect", url: execution.url, origin: new URL(execution.url).origin,
                    expiresAt: request.quote!.expiresAt, paymentId: request.paymentId } };
            }
            let result: PaymentResult;
            try {
                if (provider.preparePayment) result = await this.payReserved(reservation, execution);
                else if (execution) result = await this.executeCheckout(reservation, execution);
                else result = existing ? await provider.query(request) : await provider.pay(request);
                const resumeAutomatic = result.checkout?.type === "mock" && result.checkout.execution === "automatic";
                if (!execution && existing && canCheckout && request.mode === "mock" && result.status === "pending" &&
                    (resumeAutomatic || (!request.externalRef && !result.externalRef))) {
                    result = await provider.pay(request);
                }
            } catch (error) {
                await this.db.transaction(manager => this.events.record({ orderNo, paymentId: request.paymentId,
                    eventType: "payment_unconfirmed", success: false, reason: "Provider result unavailable" }, manager));
                throw error;
            }
            await this.confirm(request.paymentId, result);
            const prepared = canCheckout && provider.checkoutAction?.(connection, result);
            checkout = prepared && !execution ? this.paddleRedirect(reservation.entry, request) : prepared || result.checkout;
            if (execution && checkout) {
                const origin = new URL(execution.url).origin;
                await execution.verify();
                if (checkout.type === "paddle") {
                    if (!prepared || checkout.origin !== origin || !await this.checkoutAllowed(appKey, orderNo, buyer,
                        request.paymentId, undefined, checkout.transactionId)) throw new ConflictException("Checkout unavailable");
                    return { ...await this.orderAfterPayment(appKey, orderNo, buyer), checkout };
                }
                if (checkout.type === "mock" && (connection.mode !== "mock" || connection.capability))
                    throw new ConflictException("Mock checkout is not available on this connection");
                if (checkout.type === "browser-mf" && checkout.origin !== origin)
                    throw new ConflictException("Provider component is not approved on this origin");
                if (checkout.type === "redirect") {
                    const url = new URL(checkout.url);
                    if (url.protocol !== "https:" || url.origin !== connection.checkoutOrigin ||
                        url.origin !== checkout.origin || url.username || url.password) throw new ConflictException("Untrusted provider redirect");
                }
            }
        }
        const order = await this.orderAfterPayment(appKey, orderNo, buyer);
        if (checkout && (checkout.type === "browser-mf" || checkout.type === "redirect" || checkout.type === "mock" && checkout.execution === "manual") &&
            Date.parse(checkout.expiresAt) > Date.now() && order.payment?.paymentId === checkout.paymentId &&
            order.payment.status === "pending" && order.verification !== "review" &&
            (checkout.type !== "browser-mf" || (order.quote?.connection.capability?.capabilityId === checkout.capabilityId &&
                order.quote.connection.capability.contractMajor === checkout.contractMajor && order.quote.connection.capability.scope === checkout.scope)) &&
            await this.checkoutAllowed(appKey, orderNo, buyer, checkout.paymentId, checkout.type === "redirect" ? checkout.origin : undefined)) {
            return { ...order, checkout };
        }
        return order;
    }

    private async executeCheckout({ request, provider, canCheckout }: Reservation, execution: CheckoutExecution) {
        if (!canCheckout || request.externalRef || request.providerCreationStartedAt) return provider.query(request);
        await execution.verify();
        // The redirect only reserved the attempt. One opener may start the remote operation.
        const claimed = await this.db.storefrontWrite(manager => manager.update(CommercePayment, {
            paymentId: request.paymentId, status: "pending", externalRef: IsNull(), providerCreationStartedAt: IsNull(),
        }, { providerCreationStartedAt: new Date().toISOString() }));
        return claimed.affected ? provider.pay(request) : provider.query(request);
    }

    private async payReserved({ request, connection, canCheckout, entry, provider }: Reservation, execution?: CheckoutExecution) {
        if (!canCheckout || request.externalRef || request.providerCreationStartedAt) return provider.query(request);
        const url = execution?.url ?? (entry && this.paddleOrderUrl(entry, request).href);
        if (!url) throw new ConflictException("Payment requires a trusted checkout");
        await provider.validateSales?.(connection);
        const prepared = await provider.preparePayment!(request, url);
        await execution?.verify();
        const claimed = await this.db.storefrontWrite(async manager => {
            const order = await requireOrder(manager, request.appKey, request.orderNo, request.buyer);
            const accepted = await this.originalQuote(manager, order);
            const current = await this.originalConnection(manager, accepted);
            const originValid = execution
                ? Boolean(findApprovedExecutionOrigin(current, new URL(url).origin))
                : current.checkoutOrigin === connection.checkoutOrigin;
            if (order.status !== "pending" || !originValid || current.salesRevision !== connection.salesRevision ||
                !(await this.quoteAvailable(manager, accepted, current))) return false;
            const result = await manager.update(CommercePayment, { paymentId: request.paymentId, status: "pending",
                externalRef: IsNull(), providerCreationStartedAt: IsNull() },
            { providerCreationStartedAt: new Date().toISOString(), providerCheckoutIdentity: prepared.identity });
            return !!result.affected;
        });
        // A lost response leaves the original attempt reserved. The retry path only reads Paddle.
        return claimed ? prepared.submit() : provider.query(request);
    }

    private async checkoutEntry(manager: EntityManager, connection: CommerceProviderConnection,
        site?: SiteRequestContext, attempt?: CommercePayment): Promise<CheckoutEntry> {
        const app = await manager.findOne(CommerceAppRecord, { appKey: connection.appKey });
        if (!app?.shopPath || app.publicOrigin !== connection.checkoutOrigin || !app.publicOrigin.startsWith("https://"))
            throw new ConflictException("Paddle requires an approved primary shop");
        const primary = { origin: app.publicOrigin, prefix: app.shopPath };
        if (site && (!siteConnections(site)!.includes(connection.connectionId) || site.appKey !== app.appKey ||
            site.realmKey !== app.realmKey || site.applicationKey !== app.applicationKey ||
            !site.origin.startsWith("https://") || new URL(site.origin).origin !== site.origin ||
            !/^\/(?:[a-z][a-z0-9-]*(?:\/[a-z][a-z0-9-]*)*)?$/.test(site.prefix) || !site.clientId)) {
            throw new ConflictException("Payment connection is not approved for this site");
        }
        const current: CheckoutEntry = site ? { origin: site.origin, prefix: site.prefix, clientId: site.clientId } : primary;
        // Attempts that predate site grants could only be issued at the primary entry.
        if (!attempt) return current;
        const original: CheckoutEntry = attempt.checkoutEntry ?? primary;
        if (original.clientId !== current.clientId || original.origin !== current.origin || original.prefix !== current.prefix)
            throw new ConflictException("Continue checkout at the original shop");
        return original;
    }

    private paddleOrderUrl(entry: CheckoutEntry, request: PaymentRequest) {
        const url = new URL(joinPortalPath(entry.prefix, "/orders/" + encodeURIComponent(request.orderNo)), entry.origin);
        url.searchParams.set("app", request.appKey);
        return url;
    }

    private paddleRedirect(entry: CheckoutEntry | undefined, request: PaymentRequest) {
        if (!entry || !request.quote) return;
        const url = this.paddleOrderUrl(entry, request);
        url.searchParams.set("paddleCheckout", request.paymentId);
        return { type: "redirect" as const, paymentId: request.paymentId, origin: url.origin,
            expiresAt: request.quote.expiresAt, url: url.href };
    }

    async paddleCheckout(appKey: string, orderNo: string, paymentId: string, buyer: Buyer, site?: SiteRequestContext,
        verifyPrimaryShop?: () => Promise<void>) {
        const { request, connection, entry } = await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { appKey, orderNo, paymentId });
            if (!payment?.externalRef || payment.checkoutEntry?.checkoutUrl || payment.status !== "pending" || payment.verification === "review") {
                throw new NotFoundException("Checkout not found");
            }
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if (connection.providerCode !== "paddle" || connection.capability ||
                !(await this.quoteAvailable(manager, accepted, connection))) {
                throw new ConflictException("Checkout is no longer available");
            }
            return { request: paymentRequest(order, payment, accepted), connection,
                entry: await this.checkoutEntry(manager, connection, site, payment) };
        });
        const provider = await this.registry.forConnection(connection);
        if (!provider.checkoutAction) {
            throw new NotFoundException("Checkout not found");
        }
        await provider.validateSales?.(connection);
        const result = await provider.query(request);
        await this.confirm(paymentId, result);
        const action = provider.checkoutAction(connection, result);
        if (action?.type !== "paddle" || !(await this.checkoutAllowed(appKey, orderNo, buyer, paymentId, entry.origin, action.transactionId, verifyPrimaryShop))) {
            throw new ConflictException("Checkout is no longer available");
        }
        return { ...action, origin: entry.origin };
    }

    async checkout(appKey: string, orderNo: string, paymentId: string, buyer: Buyer, close = false,
        checkoutUrl?: string, connectionGrant?: readonly string[]): Promise<CheckoutConfirmation> {
        const attempt = await this.db.snapshot(async manager => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { appKey, orderNo, paymentId });
            if (!payment || payment.checkoutEntry?.checkoutUrl !== checkoutUrl || !payment.externalRef) {
                throw new NotFoundException("Checkout not found");
            }
            if (!close && payment.mode !== "mock") {
                throw new NotFoundException("Checkout not found");
            }
            if (payment.verification === "review") {
                throw new ConflictException("Payment is under review");
            }
            if (payment.status !== "pending") return null;
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            if (!close && connection.capability) {
                throw new ConflictException("Direct completion is only available for isolated mock payments");
            }
            if (connectionGrant && !connectionGrant.includes(connection.connectionId))
                throw new ConflictException("Connection outside site grant");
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

    async reconcile(appKey: string, orderNo: string,
        scope?: { connectionId: string; paymentId: string; externalRef?: string },
        report?: (finding: RecoveryFinding) => void): Promise<"verified" | "unlinked" | "rejected" | "pending"> {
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
        if (typeof attempt === "string") {
            report?.(attempt === "unlinked" ? "no_match" : "conflict");
            return attempt;
        }
        const provider = await this.registry.forConnection(attempt.quote!.connection);
        const candidate = provider.preparePayment && attempt.providerCreationStartedAt &&
            attempt.providerCheckoutIdentity && !attempt.externalRef ? scope?.externalRef : undefined;
        const result = await provider.query(candidate ? { ...attempt, externalRef: candidate } : attempt);
        if (scope?.externalRef && scope.externalRef !== result.externalRef) throw new ServiceUnavailableException("Event transaction is not yet verified");
        await this.confirm(attempt.paymentId, result);
        const order = await this.orderAfterPayment(appKey, orderNo, attempt.buyer);
        if (report) {
            const payment = await this.getPayment(appKey, orderNo, attempt.paymentId);
            report(payment?.status === "succeeded" ? "confirmed" : payment?.status === "failed" ? "failed" :
                payment?.externalRef || result.evidence ? "pending" : "no_match");
        }
        if (attempt.billingInterval && order.status !== "paid" && result.evidence?.state === "captured") return "pending";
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

    private checkoutAllowed(appKey: string, orderNo: string, buyer: Buyer, paymentId: string, redirectOrigin?: string, releasedRef?: string, verifyPrimaryShop?: () => Promise<void>) {
        const check = async (manager: EntityManager) => {
            const order = await requireOrder(manager, appKey, orderNo, buyer);
            const payment = await manager.findOne(CommercePayment, { orderNo, paymentId, status: "pending" });
            if (!payment || !payment.externalRef || payment.verification === "review") return false;
            const accepted = await this.originalQuote(manager, order);
            const connection = await this.originalConnection(manager, accepted);
            const trustedRedirect = payment.checkoutEntry?.checkoutUrl ? connection.checkoutOrigin :
                payment.checkoutEntry?.origin ?? connection.checkoutOrigin;
            if ((redirectOrigin && trustedRedirect !== redirectOrigin) ||
                !(await this.quoteAvailable(manager, accepted, connection))) return false;
            if (!releasedRef) return true;
            if (payment.externalRef !== releasedRef) return false;
            await verifyPrimaryShop?.();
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
        return releasedRef ? this.db.storefrontWrite(check) : this.db.snapshot(check);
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

    private reserve(appKey: string, orderNo: string, buyer: Buyer, retryOf?: string, site?: SiteRequestContext,
        execution?: CheckoutExecution, verifyPrimaryShop?: () => Promise<void>): Promise<Reservation | null> {
        return this.db.storefrontWrite(async manager => {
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
            if (site && !siteConnections(site)!.includes(connection.connectionId)) throw new ConflictException("Connection outside site grant");
            if (latest?.status === "pending" && latest.verification === "review") return null;
            if (latest?.status === "pending") {
                const sameUrl = latest.checkoutEntry?.checkoutUrl === execution?.url;
                const sameOrigin = !execution?.executionOrigin ||
                    paymentExecutionOrigin(latest.checkoutEntry) === execution.executionOrigin;
                if (!sameUrl || !sameOrigin) {
                    throw new ConflictException("Resume payment at the original checkout");
                }
            }
            let entry: CheckoutEntry | undefined;
            if (execution) {
                if (provider.preparePayment && !findApprovedExecutionOrigin(connection, new URL(execution.url).origin))
                    throw new ConflictException("Payment connection is not approved for this checkout");
                entry = {
                    ...execution.source,
                    checkoutUrl: execution.url,
                    ...(execution.mode ? { mode: execution.mode } : {}),
                    ...(execution.executionOrigin ? { executionOrigin: execution.executionOrigin } : {}),
                    recoveryUrl: execution.url,
                    connectionId: connection.connectionId,
                    ...(execution.checkoutId ? { checkoutId: execution.checkoutId } : {}),
                };
            } else if (provider.preparePayment) {
                await verifyPrimaryShop?.();
                entry = await this.checkoutEntry(manager, connection, site, latest?.status === "pending" ? latest : undefined);
            }
            if (latest?.status === "pending") {
                return { entry, request: paymentRequest(order, latest, accepted), provider, connection, existing: true, canCheckout };
            }
            if (!canCheckout) throw new ConflictException("Accepted quote is no longer available");

            const payment: CommercePayment = {
                paymentId: randomUUID(), orderNo, appKey, checkoutEntry: entry, source: retryOf ?? FIRST_ATTEMPT, attempt: (latest?.attempt ?? 0) + 1,
                providerCode: order.providerCode, mode: connection.mode, status: "pending", slot: PENDING_SLOT,
                amountMinor: order.product.amountMinor, currency: order.product.currency, externalRef: null,
                externalAttemptId: null,
            };
            await manager.insert(CommercePayment, payment);
            if (execution?.checkoutUpdate) {
                const { sessionId, expectedRevision, handoff, source } = execution.checkoutUpdate;
                const where = expectedRevision !== undefined ? { sessionId, revision: expectedRevision } : { sessionId };
                const update: Partial<CommerceCheckout> = {
                    ...(handoff !== undefined ? { handoff } : {}),
                    ...(source !== undefined ? { source } : {}),
                };
                const updated = await manager.update(CommerceCheckout, where, {
                    ...update,
                    revision: expectedRevision !== undefined ? expectedRevision + 1 : () => "revision + 1",
                });
                if (!updated.affected) {
                    throw new CommerceBuyerError("revision_conflict", "Checkout changed while reserving payment");
                }
            }
            await this.events.record({ orderNo, paymentId: payment.paymentId, eventType: "payment_requested", success: true }, manager);
            return { entry, request: paymentRequest(order, payment, accepted), provider, connection, existing: false, canCheckout };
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
