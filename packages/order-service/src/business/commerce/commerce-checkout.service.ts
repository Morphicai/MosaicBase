import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { IsNull } from "typeorm";
import type { Buyer, CheckoutAction, CheckoutLink, OrderVerification, PurchaseQuote } from "@mosaic-base/commerce-contract";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import { CheckoutAuthorization, CommerceAccess, CommerceRequest, siteConnections } from "./commerce.access";
import { CommerceBuyerError } from "./commerce-buyer-error";
import { CommerceCatalogService } from "./commerce-catalog.service";
import { CommerceChannelsService } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import type { CreateQuoteDto, ProductCheckoutDto } from "./commerce.dto";
import { CheckoutHandoffBinding, CheckoutSource, CommerceAppRecord, CommerceCheckout, CommerceOrder, CommercePayment, CommerceQuote } from "./commerce.entity";
import { CommerceOrderService } from "./commerce-order.service";
import { CheckoutExecution, CommercePaymentService } from "./commerce-payment.service";
import { CHECKOUT_LIFETIME_MS, checkoutRequestKey, effectiveCheckoutApplicationKey, effectiveCheckoutPath,
    effectiveCheckoutPublicOrigin, hasHostedBinding, orderRequestDigest, purchaseFingerprint, siteIdentityMatches } from "./commerce-checkout-claim";

function checkoutLink(session: CommerceCheckout): CheckoutLink {
    const checkoutPath = effectiveCheckoutPath(session);
    if (!checkoutPath) throw new ConflictException("Checkout is not enabled");
    const publicOrigin = effectiveCheckoutPublicOrigin(session);
    const { sessionId, expiresAt } = session;
    return { sessionId, expiresAt, url: new URL(checkoutPath + "/" + sessionId, publicOrigin).href };
}

function quoteView(quote: PurchaseQuote) {
    const { quoteId, amountMinor, currency, subtotalMinor, taxMinor, expiresAt, bindingId, priceOptionId, mode } = quote;
    return { quoteId, amountMinor, currency, subtotalMinor, taxMinor, expiresAt, bindingId, priceOptionId, mode };
}

function orderView(session: CommerceCheckout, order: OrderVerification, grant: CheckoutAuthorization, action?: CheckoutAction) {
    const { orderNo, amountMinor, currency, verification, payment, status, product } = order;
    return {
        checkoutPath: effectiveCheckoutPath(session), appKey: session.appKey, name: product.name, productCode: product.productCode, expiresAt: session.expiresAt,
        order: { orderNo, status, amountMinor, currency, verification,
            payment: payment && { paymentId: payment.paymentId, status: payment.status, mode: payment.mode } },
        quote: order.quote && quoteView(order.quote), returnUrl: grant.returnUrl ?? null,
        ...(action && status === "pending" && payment?.status === "pending" && verification !== "review"
            ? { action, capability: order.quote?.connection.capability } : {}),
    };
}

@Injectable()
export class CommerceCheckoutService {
    constructor(private readonly db: CommerceDatabase, private readonly access: CommerceAccess,
        private readonly catalog: CommerceCatalogService, private readonly channels: CommerceChannelsService,
        private readonly orders: CommerceOrderService, private readonly payments: CommercePaymentService) {}

    private source(app: CommerceAppRecord, kind: CheckoutSource["kind"], site?: SiteRequestContext, serviceKey?: string): CheckoutSource {
        if (!app.checkoutPath || !app.applicationKey) throw new ConflictException("Checkout is not enabled");
        return { kind, publicOrigin: app.publicOrigin, applicationKey: app.applicationKey, checkoutPath: app.checkoutPath,
            checkoutReturnPath: app.checkoutReturnPath ?? undefined, checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            shopPath: app.shopPath ?? undefined,
            origin: site?.origin ?? app.publicOrigin,
            ...(site && { site: { origin: site.origin, prefix: site.prefix, clientId: site.clientId, version: site.version } }),
            ...(serviceKey && { serviceKey }) };
    }

    private handoffBinding(app: CommerceAppRecord, kind: CheckoutSource["kind"], expiresAt: string,
        site?: SiteRequestContext, connections?: string[]): CheckoutHandoffBinding {
        if (!app.checkoutPath || !app.applicationKey) throw new ConflictException("Checkout is not enabled");
        return {
            checkoutPath: app.checkoutPath,
            publicOrigin: app.publicOrigin,
            applicationKey: app.applicationKey,
            checkoutReturnPath: app.checkoutReturnPath ?? undefined,
            checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            delegatedOperations: kind === "product"
                ? ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"]
                : kind === "draft"
                    ? ["confirm", "pay", "retry", "refresh", "complete", "cancel"]
                    : ["pay", "retry", "refresh", "complete", "cancel"],
            ...(connections ? { delegatedConnections: [...connections] } : {}),
            ...(site?.version !== undefined ? { sourceVersion: site.version } : {}),
            originProtocol: "v1",
            issuedAt: new Date().toISOString(),
            expiresAt,
        };
    }

    // A session locates existing Commerce records. It never carries the amount or grants access to an order.
    private async create(app: CommerceAppRecord, buyer: Buyer, source: CheckoutSource, requestId: string,
        productCode: string, quoteId: string | null = null, orderNo: string | null = null, site?: SiteRequestContext) {
        if (!app.salesEnabled || buyer.realmKey !== app.realmKey) throw new ForbiddenException("Checkout unavailable");
        const { appKey } = app;
        const requestKey = checkoutRequestKey(appKey, buyer, source.kind, requestId, source.serviceKey);
        const orderRequestHash = source.kind === "product" ? orderRequestDigest(requestId) : null;
        const now = new Date();
        const expiresAt = new Date(now.getTime() + CHECKOUT_LIFETIME_MS).toISOString();
        const handoff = this.handoffBinding(app, source.kind, expiresAt, site, siteConnections(site));
        const fingerprint = purchaseFingerprint(source.kind,
            source.kind === "product" ? productCode : source.kind === "draft" ? quoteId! : orderNo!, source);
        const session: CommerceCheckout = { sessionId: randomUUID(), appKey, userId: buyer.userId, realmKey: buyer.realmKey,
            requestKey, productCode, quoteId, orderNo, source, expiresAt, revision: 1, createdAt: now.toISOString(),
            fingerprint, orderRequestHash, handoff };
        const auth = await this.authorize(session);
        if (auth.grant.resourceKeys) session.handoff = { ...handoff, delegatedConnections: [...auth.grant.resourceKeys] };
        const find = async () => {
            const located = await this.db.read(async manager => {
            const byKey = await manager.findOne(CommerceCheckout, { requestKey });
            if (byKey) return { existing: byKey };
            if (orderRequestHash) {
                const byHash = await manager.findOne(CommerceCheckout, {
                    appKey, realmKey: buyer.realmKey, userId: buyer.userId, orderRequestHash,
                });
                if (byHash) return { existing: byHash };
                const legacyOrder = await manager.findOne(CommerceOrder, {
                    appKey, realmKey: buyer.realmKey, userId: buyer.userId, requestId: orderRequestHash,
                });
                if (legacyOrder) {
                    const byOrder = await manager.findOne(CommerceCheckout, { appKey, orderNo: legacyOrder.orderNo });
                    if (byOrder) return { existing: byOrder };
                    if (legacyOrder.kind !== "one_time" || legacyOrder.product.productCode !== productCode) {
                        throw new ConflictException("Checkout request already used");
                    }
                    return { legacyOrder };
                }
            }
            return {};
            });
            if (located.existing) return located.existing;
            if (located.legacyOrder) {
                if (auth.grant.resourceKeys) {
                    const legacyQuote = await this.db.read(manager => manager.findOne(CommerceQuote, {
                        appKey, quoteId: located.legacyOrder!.quoteId, realmKey: buyer.realmKey, userId: buyer.userId,
                    }));
                    if (!legacyQuote || !auth.grant.resourceKeys.includes(legacyQuote.snapshot.connection.connectionId)) {
                        throw new ForbiddenException("Connection outside site grant");
                    }
                }
                const attached: CommerceCheckout = {
                    ...session,
                    quoteId: located.legacyOrder.quoteId,
                    orderNo: located.legacyOrder.orderNo,
                };
                try {
                    await this.db.storefrontWrite(manager => manager.insert(CommerceCheckout, attached));
                    return attached;
                } catch (error) {
                    if (!isUniqueViolation(error)) throw error;
                    return this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo: located.legacyOrder!.orderNo }));
                }
            }
            return undefined;
        };
        let existing = await find();
        if (!existing) {
            if (source.kind === "product" && app.legacyOneTimeEnabled === false) {
                throw new CommerceBuyerError("checkout_unavailable", "Legacy one-time checkout is disabled for this application");
            }
            try {
                await this.db.storefrontWrite(async manager => {
                    await manager.insert(CommerceCheckout, session);
                    if (source.kind !== "draft" || !quoteId) return;
                    // Serialize against direct draft confirmation. Only one entry owns a quote.
                    const claimed = await manager.update(CommerceQuote, {
                        appKey, quoteId, userId: buyer.userId, realmKey: buyer.realmKey, checkoutSessionId: IsNull(),
                    }, { checkoutSessionId: session.sessionId });
                    if (!claimed.affected || await manager.findOne(CommerceOrder, { appKey, quoteId }))
                        throw new ConflictException("Transaction draft already used");
                });
                return session;
            } catch (error) {
                if (!isUniqueViolation(error)) throw error;
                existing = await find();
            }
        }
        if (!existing) throw new ConflictException("Checkout request already used");
        if (source.kind === "draft" && (!existing.source.serviceKey || (existing.orderNo && !hasHostedBinding(existing)))) {
            throw new ConflictException("Transaction draft already used");
        }
        if (orderRequestHash) {
            const existingOrder = await this.db.read(manager => manager.findOne(CommerceOrder, {
                appKey, realmKey: buyer.realmKey, userId: buyer.userId, requestId: orderRequestHash,
            }));
            if (existingOrder && existing.orderNo && existingOrder.orderNo !== existing.orderNo) {
                throw new ConflictException("Conflicting historical order records detected");
            }
        }
        const sameOrigin = existing.source.kind === source.kind &&
            existing.source.publicOrigin === source.publicOrigin &&
            existing.source.serviceKey === source.serviceKey &&
            siteIdentityMatches(existing.source.site, source.site) &&
            (!site || existing.source.site?.version === undefined || existing.source.site.version === site.version);
        if (existing.productCode !== productCode || !sameOrigin ||
            (quoteId && quoteId !== existing.quoteId)) throw new ConflictException("Checkout request already used");
        if (!hasHostedBinding(existing)) {
            if (Date.parse(existing.expiresAt) <= Date.now()) throw new ConflictException("Checkout expired");
            if (site && existing.source.site) {
                throw new ForbiddenException("Use unified checkout handoff for this checkout");
            }
            const nextHandoff = this.handoffBinding(app, source.kind, existing.expiresAt, site, auth.grant.resourceKeys);
            const nextSource: CheckoutSource = {
                ...existing.source,
                publicOrigin: app.publicOrigin,
                applicationKey: app.applicationKey,
                checkoutPath: app.checkoutPath,
                checkoutReturnPath: app.checkoutReturnPath ?? undefined,
                checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
                shopPath: app.shopPath ?? undefined,
            };
            const candidate: CommerceCheckout = { ...existing, handoff: nextHandoff, source: nextSource };
            const authorized = await this.authorize(candidate);
            const finalHandoff = authorized.grant.resourceKeys
                ? { ...nextHandoff, delegatedConnections: [...authorized.grant.resourceKeys] } : nextHandoff;
            await this.db.storefrontWrite(manager => manager.update(CommerceCheckout,
                { sessionId: existing!.sessionId, revision: existing!.revision ?? 1 },
                { handoff: finalHandoff, source: nextSource, revision: (existing!.revision ?? 1) + 1 }));
            existing = await this.db.read(manager => manager.findOne(CommerceCheckout, { sessionId: existing!.sessionId })) ?? existing;
            return existing;
        }
        await this.authorize(existing);
        if (Date.parse(existing.expiresAt) <= Date.now()) throw new ConflictException("Checkout expired");
        return existing;
    }

    async product(appKey: string, request: CommerceRequest, input: ProductCheckoutDto) {
        const buyer = await this.access.buyer(appKey, request);
        const app = await this.access.application(appKey);
        const productCode = input.productCode.toLowerCase();
        await this.productOptions(appKey, productCode, siteConnections(request.siteContext));
        const session = await this.create(app, buyer, this.source(app, "product", request.siteContext), input.requestId, productCode, null, null, request.siteContext);
        return checkoutLink(session);
    }

    async draft(appKey: string, quoteId: string, serviceKey: string) {
        const app = await this.access.application(appKey);
        const quote = await this.db.read(manager => manager.findOne(CommerceQuote, { appKey, quoteId }));
        if (!quote?.externalPurchase || quote.externalPurchase.businessServiceKey !== serviceKey)
            throw new NotFoundException("Transaction draft not found");
        if (Date.parse(quote.snapshot.expiresAt) <= Date.now()) throw new ConflictException("Quote expired");
        const session = await this.create(app, quote, this.source(app, "draft", undefined, serviceKey),
            quoteId, quote.snapshot.productCode, quoteId);
        return checkoutLink(session);
    }

    async pay(appKey: string, orderNo: string, request: CommerceRequest, retryOf?: string) {
        const buyer = await this.access.buyer(appKey, request);
        const app = await this.access.application(appKey);
        const site = request.siteContext;
        const order = await this.orders.get(appKey, orderNo, buyer);
        if (order.status === "paid") return order;
        const direct = () => this.payments.pay(appKey, orderNo, buyer, retryOf, site, undefined,
            site ? undefined : () => this.access.assertPaddlePrimaryShop(app, orderNo));
        if (!app.checkoutPath) {
            const previous = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo,
                realmKey: buyer.realmKey, userId: buyer.userId }));
            if (previous && hasHostedBinding(previous)) throw new ConflictException("Checkout was disabled");
            return direct();
        }
        if (order.kind !== "one_time") return direct();
        const pending = order.payment?.status === "pending" && await this.db.read(manager =>
            manager.findOne(CommercePayment, { appKey, orderNo, paymentId: order.payment!.paymentId }));
        // An attempt released before this checkout was enabled must keep its original provider entry.
        if (pending && !pending.checkoutEntry?.checkoutUrl) return direct();
        const prior = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo }));
        let session = prior ?? await this.create(app, buyer, this.source(app, "order", site), orderNo,
            order.product.productCode, order.quote?.quoteId, orderNo, site);
        const hasBoundSource = Boolean(session.source.origin || session.source.site || hasHostedBinding(session));
        if (hasBoundSource && (
            !siteIdentityMatches(session.source.site, site) ||
            (site && session.source.site?.version !== undefined && session.source.site.version !== site.version)
        )) {
            throw new ConflictException("Continue payment at the original site");
        }
        if (pending && pending.checkoutEntry?.mode && pending.checkoutEntry.mode !== "hosted") {
            throw new ConflictException("Resume payment at the original checkout");
        }
        let checkoutUpdate: CheckoutExecution["checkoutUpdate"];
        if (!hasHostedBinding(session)) {
            if (site && session.source.site) {
                throw new ForbiddenException("Use unified checkout handoff for this checkout");
            }
            const nextSource: CheckoutSource = {
                ...session.source,
                publicOrigin: app.publicOrigin,
                applicationKey: app.applicationKey,
                checkoutPath: app.checkoutPath,
                checkoutReturnPath: app.checkoutReturnPath ?? undefined,
                checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
                shopPath: app.shopPath ?? undefined,
                origin: site?.origin ?? app.publicOrigin,
                ...(session.source.site
                    ? { site: session.source.site }
                    : site
                        ? { site: { origin: site.origin, prefix: site.prefix, clientId: site.clientId, version: site.version } }
                        : {}),
            };
            const nextHandoff = this.handoffBinding(app, session.source.kind, session.expiresAt, site, siteConnections(site));
            const candidate: CommerceCheckout = { ...session, source: nextSource, handoff: nextHandoff };
            const auth = await this.authorize(candidate);
            const finalHandoff = auth.grant.resourceKeys
                ? { ...nextHandoff, delegatedConnections: [...auth.grant.resourceKeys] } : nextHandoff;
            checkoutUpdate = {
                sessionId: session.sessionId,
                expectedRevision: session.revision ?? 1,
                source: nextSource,
                handoff: finalHandoff,
            };
            session = { ...session, source: nextSource, handoff: finalHandoff };
        }
        const execution = { ...this.execution(session, true), ...(checkoutUpdate ? { checkoutUpdate } : {}) };
        await execution.verify();
        return this.payments.pay(appKey, orderNo, buyer, retryOf, site, execution);
    }

    private execution(session: CommerceCheckout, handoff = false): CheckoutExecution {
        const { source } = session;
        return {
            url: checkoutLink(session).url,
            handoff,
            mode: "hosted",
            executionOrigin: effectiveCheckoutPublicOrigin(session),
            checkoutId: session.sessionId,
            source: source.site ?? { origin: effectiveCheckoutPublicOrigin(session), prefix: source.shopPath ?? effectiveCheckoutPath(session)! },
            verify: async () => {
                await this.authorize(session);
                if (Date.parse(session.expiresAt) <= Date.now()) throw new ConflictException("Checkout expired");
            },
        };
    }

    private async authorize(session: CommerceCheckout) {
        const { appKey, source, realmKey, userId, quoteId } = session;
        const app = await this.access.application(appKey);
        const checkoutPath = effectiveCheckoutPath(session);
        const publicOrigin = effectiveCheckoutPublicOrigin(session);
        const applicationKey = effectiveCheckoutApplicationKey(session);
        const returnBinding = session.handoff?.checkoutReturnBinding ?? source.checkoutReturnBinding;
        const returnPath = session.handoff?.checkoutReturnPath ?? source.checkoutReturnPath;
        if (app.publicOrigin !== publicOrigin || app.applicationKey !== applicationKey ||
            app.realmKey !== realmKey || app.checkoutPath !== checkoutPath ||
            (app.checkoutReturnBinding ?? undefined) !== returnBinding ||
            (app.shopPath ?? undefined) !== source.shopPath || (app.checkoutReturnPath ?? undefined) !== returnPath)
            throw new ForbiddenException("Checkout registration changed");
        const quote = quoteId ? await this.db.read(manager => manager.findOne(CommerceQuote, { appKey, quoteId, realmKey, userId })) : null;
        if (quoteId && (!quote || quote.snapshot.productCode !== session.productCode)) throw new NotFoundException("Quote not found");
        if (source.serviceKey && (quote?.externalPurchase?.businessServiceKey !== source.serviceKey ||
            !await this.access.draftAuthorized(appKey, source.serviceKey, quote.snapshot.pricing.source === "mosaic")))
            throw new ForbiddenException("Transaction service authorization changed");
        const grant = await this.access.authorizeCheckout(app, session, quote?.snapshot.connection.connectionId);
        return { grant, quote };
    }

    private async resolve(sessionId: string, request: CommerceRequest, readOrder = false) {
        const buyer = request.clientUser;
        if (!buyer || request.siteContext || request.get("x-mosaic-portal-origin"))
            throw new ForbiddenException("Checkout requires the registered host");
        const session = await this.db.read(manager => manager.findOne(CommerceCheckout, {
            sessionId, realmKey: buyer.realmKey, userId: buyer.userId,
        }));
        if (!session) throw new NotFoundException("Checkout not found");
        if (request.get("origin") !== effectiveCheckoutPublicOrigin(session)) throw new ForbiddenException("Checkout origin mismatch");
        // Expiration ends the ability to initiate payment. An authenticated buyer may still check an existing order.
        if (Date.parse(session.expiresAt) <= Date.now() && !(readOrder && session.orderNo))
            throw new ConflictException("Checkout expired");
        return { buyer, session, ...await this.authorize(session) };
    }

    private async productOptions(appKey: string, productCode: string, connections?: readonly string[]) {
        const [product] = await this.catalog.list(appKey, true, undefined, undefined, undefined, undefined, true, productCode, connections);
        if (!product || product.purchaseType !== "one_time" || !product.channels.length)
            throw new NotFoundException("Checkout product unavailable");
        return { name: product.name, channels: product.channels };
    }

    async view(id: string, request: CommerceRequest) {
        const { buyer, session, grant, quote } = await this.resolve(id, request, true);
        const { appKey, productCode, orderNo, expiresAt } = session;
        const checkoutPath = effectiveCheckoutPath(session);
        if (orderNo) return orderView(session, await this.orders.get(appKey, orderNo, buyer), grant);
        const offer = quote && Date.parse(quote.snapshot.expiresAt) > Date.now() ? quoteView(quote.snapshot) : undefined;
        if (session.source.kind === "draft") {
            if (!offer || !quote?.externalPurchase) throw new ConflictException("Quote expired");
            return { checkoutPath, appKey, productCode, expiresAt, name: quote.externalPurchase.product.name, quote: offer };
        }
        const product = await this.productOptions(appKey, productCode, grant.resourceKeys);
        return { checkoutPath, appKey, productCode, expiresAt, ...product, quote: offer };
    }

    async quote(id: string, request: CommerceRequest, input: CreateQuoteDto) {
        const { buyer, session, grant } = await this.resolve(id, request);
        if (session.source.kind !== "product" || session.orderNo) throw new ConflictException("Checkout terms already fixed");
        const quote = await this.channels.createQuote(session.appKey, session.productCode, buyer, input, grant.resourceKeys, id);
        const selected = await this.db.storefrontWrite(manager => manager.update(CommerceCheckout,
            { sessionId: id, orderNo: IsNull(), quoteId: session.quoteId ?? IsNull() },
            { quoteId: quote.quoteId, revision: (session.revision ?? 1) + 1 }));
        if (!selected.affected) throw new ConflictException("Checkout selection changed");
        return this.view(id, request);
    }

    async confirm(id: string, request: CommerceRequest, quoteId: string) {
        const { buyer, session, grant } = await this.resolve(id, request);
        if (session.quoteId !== quoteId) throw new ConflictException("Confirm the current checkout quote");
        if (!session.orderNo) {
            const requestId = session.source.kind === "draft" ? "transaction:" + quoteId : "checkout:" + id;
            const prehashedRequestId = session.source.kind === "product" ? session.orderRequestHash ?? undefined : undefined;
            await this.orders.create(session.appKey, buyer, { quoteId, requestId }, grant.resourceKeys, session,
                prehashedRequestId ? { prehashedRequestId } : undefined);
        }
        return this.view(id, request);
    }

    async open(id: string, request: CommerceRequest, retryOf?: string) {
        const { buyer, session } = await this.resolve(id, request);
        if (!session.orderNo) throw new BadRequestException("Confirm the quote before opening checkout");
        const result = await this.payments.pay(session.appKey, session.orderNo, buyer, retryOf, undefined, this.execution(session));
        const { grant } = await this.authorize(session);
        return orderView(session, result, grant, result.checkout);
    }

    async refresh(id: string, request: CommerceRequest) {
        const { session } = await this.resolve(id, request, true);
        if (session.orderNo) {
            const payment = await this.db.read(manager => manager.findOne(CommercePayment, {
                appKey: session.appKey, orderNo: session.orderNo, status: "pending",
            }));
            if (payment && (payment.externalRef || payment.providerCreationStartedAt) && payment.verification !== "review")
                await this.payments.reconcile(session.appKey, session.orderNo);
        }
        return this.view(id, request);
    }

    async finish(id: string, request: CommerceRequest, paymentId: string, cancel: boolean) {
        const { buyer, session, grant } = await this.resolve(id, request);
        if (!session.orderNo) throw new BadRequestException("Checkout has no payment");
        await this.payments.checkout(session.appKey, session.orderNo, paymentId, buyer, cancel, checkoutLink(session).url, grant.resourceKeys);
        return this.view(id, request);
    }
}
