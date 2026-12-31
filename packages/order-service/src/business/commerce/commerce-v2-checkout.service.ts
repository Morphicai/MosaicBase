import {
    BadRequestException,
    ConflictException,
    ForbiddenException,
    HttpStatus,
    Injectable,
    Logger,
    NotFoundException,
    OnModuleDestroy,
    OnModuleInit,
} from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { IsNull } from "typeorm";
import { joinPortalPath, portalPathSuffix } from "@mosaic-base/common/dist/utils/portal-origin";
import type {
    Buyer,
    CheckoutAction,
    CheckoutChannelOption,
    CheckoutCreateResult,
    CheckoutExecutionMode,
    CheckoutHandoff,
    CheckoutOperation,
    CheckoutOrderSummary,
    CheckoutPayAction,
    CheckoutPayResult,
    CheckoutPhase,
    CheckoutQuoteView,
    CheckoutSnapshot,
    CheckoutUnavailableReason,
    OrderVerification,
    PaymentProvider,
    PurchaseQuote,
    RestrictedCheckoutReceipt,
} from "@mosaic-base/commerce-contract";
import type { SiteRequestContext } from "@mosaic-base/server-sdk";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import {
    type CheckoutAuthorization,
    type CheckoutSourceOperation,
    CommerceAccess,
    type CommerceRequest,
    siteConnections,
} from "./commerce.access";
import { CommerceBuyerError } from "./commerce-buyer-error";
import { canSellInEnvironment, CommerceChannelsService, requireConnection } from "./commerce-channels.service";
import {
    CHECKOUT_LIFETIME_MS,
    checkoutRequestKey,
    effectiveCheckoutPath,
    effectiveCheckoutPublicOrigin,
    effectiveConnectionOrigins,
    findApprovedExecutionOrigin,
    hasHostedBinding,
    orderRequestDigest,
    paymentExecutionOrigin,
    purchaseFingerprint,
    siteIdentityMatches,
} from "./commerce-checkout-claim";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import {
    type CheckoutHandoffBinding,
    type CheckoutSource,
    CommerceAppRecord,
    CommerceCheckout,
    CommerceOrder,
    CommercePayment,
    CommerceProviderConnection,
    CommerceQuote,
} from "./commerce.entity";
import { CommerceOrderService } from "./commerce-order.service";
import { type CheckoutExecution, CommercePaymentService } from "./commerce-payment.service";
import { CommerceMockProvider } from "./mock-payment.provider";
import type {
    CreateV2CheckoutDto,
    V2CheckoutConfirmDto,
    V2CheckoutFinishDto,
    V2CheckoutHandoffDto,
    V2CheckoutPayDto,
    V2CheckoutQuoteDto,
} from "./commerce-v2-checkout.dto";

const ALL_DELEGATED_OPS: CheckoutOperation[] = ["quote", "confirm", "pay", "retry", "refresh", "complete", "cancel"];

function defaultOpsForKind(kind: CheckoutSource["kind"]): CheckoutOperation[] {
    if (kind === "product") return [...ALL_DELEGATED_OPS];
    if (kind === "draft") return ["confirm", "pay", "retry", "refresh", "complete", "cancel"];
    return ["pay", "retry", "refresh", "complete", "cancel"];
}

function isLegacyHostedHandoff(session: Pick<CommerceCheckout, "handoff">): boolean {
    return !session.handoff || session.handoff.originProtocol === "v1";
}

function primaryResumeSourceOp(session: Pick<CommerceCheckout, "handoff" | "source">): CheckoutSourceOperation {
    if (isLegacyHostedHandoff(session)) {
        return session.source.kind === "product" ? "checkouts" : "pay";
    }
    return "v2_handoff";
}

function siteAllowsV2(site: SiteRequestContext | undefined, appKey: string, method: string, path: string): boolean {
    if (!site) return true;
    const rules = site.allow;
    if (!Array.isArray(rules) || !rules.length) return false;
    const parts = path.slice(1).split("/");
    return rules.some(rule => {
        const [verb, pattern] = rule.split(" ");
        if (verb !== method || !pattern) return false;
        const expected = pattern.slice(1).split("/");
        return parts.length === expected.length && expected.every((segment, index) =>
            segment === ":appKey"
                ? parts[index] === appKey
                : segment.startsWith(":")
                    ? /^[A-Za-z0-9_-]{1,128}$/.test(parts[index])
                    : segment === parts[index]);
    });
}

function quoteView(quote: PurchaseQuote): CheckoutQuoteView {
    const { quoteId, amountMinor, currency, subtotalMinor, taxMinor, expiresAt, bindingId, priceOptionId, mode, billingInterval } = quote;
    return { quoteId, amountMinor, currency, subtotalMinor, taxMinor, expiresAt, bindingId, priceOptionId, mode, ...(billingInterval && { billingInterval }) };
}

function intersectStrings(a?: readonly string[], b?: readonly string[]): string[] | undefined {
    if (!a && !b) return undefined;
    if (!a) return [...b!];
    if (!b) return [...a];
    const setB = new Set(b);
    return a.filter(item => setB.has(item));
}

function resolveRecoveryUrl(
    app: CommerceAppRecord,
    connection: CommerceProviderConnection,
    origin: string,
    checkoutId: string,
    orderNo: string,
    site?: Pick<SiteRequestContext, "origin" | "prefix"> | null,
    siteShopMounted?: boolean,
): string | null {
    const entry = findApprovedExecutionOrigin(connection, origin);
    if (!entry) return null;
    if (entry.recoveryPath) {
        const expanded = entry.recoveryPath
            .replace("{orderNo}", encodeURIComponent(orderNo))
            .replace("{checkoutId}", encodeURIComponent(checkoutId));
        const url = new URL(expanded, origin);
        if (origin === app.publicOrigin && app.shopPath && portalPathSuffix(url.pathname, app.shopPath) !== null &&
            siteShopMounted !== true) return null;
        return url.href;
    }
    if (origin === app.publicOrigin && app.checkoutPath) {
        return new URL(app.checkoutPath + "/" + checkoutId, app.publicOrigin).href;
    }
    if (app.shopPath && siteShopMounted === true && (origin === app.publicOrigin || site?.origin === origin)) {
        const prefix = site?.origin === origin ? site.prefix : app.shopPath;
        const url = new URL(joinPortalPath(prefix, "/orders/" + encodeURIComponent(orderNo)), origin);
        url.searchParams.set("app", app.appKey);
        return url.href;
    }
    return null;
}

function hostedUrl(app: Pick<CommerceAppRecord, "publicOrigin" | "checkoutPath">, checkoutId: string): string {
    if (!app.checkoutPath) throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is not enabled");
    return new URL(app.checkoutPath + "/" + checkoutId, app.publicOrigin).href;
}

interface ResolvedContext {
    app: CommerceAppRecord;
    buyer: Buyer;
    session: CommerceCheckout;
    site?: SiteRequestContext;
    grant: CheckoutAuthorization;
    currentOrigin: string;
    allowedConnections?: string[];
    delegatedConnections?: string[];
    allowedOps: Set<CheckoutOperation>;
    canHandoff: boolean;
    isPrimaryResumingForeign: boolean;
}

@Injectable()
export class CommerceV2CheckoutService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CommerceV2CheckoutService.name);
    private readonly refreshInFlight = new Map<string, Promise<void>>();
    private readonly lastRefreshAt = new Map<string, number>();
    private pruneTimer: ReturnType<typeof setInterval> | null = null;
    private pruneInFlight = false;

    constructor(
        private readonly db: CommerceDatabase,
        private readonly access: CommerceAccess,
        private readonly channels: CommerceChannelsService,
        private readonly orders: CommerceOrderService,
        private readonly payments: CommercePaymentService,
        private readonly registry: PaymentProviderRegistry,
    ) {}

    onModuleInit() {
        if (this.pruneTimer) {
            clearInterval(this.pruneTimer);
            this.pruneTimer = null;
        }
        const raw = process.env.COMMERCE_CHECKOUT_PRUNE_INTERVAL_MS;
        const intervalMs = raw !== undefined
            ? Number(raw)
            : (process.env.NODE_ENV === "test" ? 0 : 5 * 60_000);
        if (!Number.isFinite(intervalMs) || intervalMs <= 0) return;
        const period = Math.max(100, Math.floor(intervalMs));
        this.pruneTimer = setInterval(() => {
            if (this.pruneInFlight) return;
            this.pruneInFlight = true;
            void this.pruneExpiredUnconfirmedCheckouts()
                .then(({ pruned }) => {
                    if (pruned > 0) {
                        this.logger.log(JSON.stringify({ event: "checkout_expired_pruned", pruned }));
                    }
                })
                .catch(error => {
                    this.logger.warn(JSON.stringify({
                        event: "checkout_expired_prune_failed",
                        reason: error instanceof Error ? error.name : "unknown_error",
                    }));
                })
                .finally(() => {
                    this.pruneInFlight = false;
                });
        }, period);
        this.pruneTimer.unref?.();
    }

    onModuleDestroy() {
        if (this.pruneTimer) {
            clearInterval(this.pruneTimer);
            this.pruneTimer = null;
        }
    }

    async create(appKey: string, request: CommerceRequest, input: CreateV2CheckoutDto): Promise<CheckoutCreateResult> {
        const startedAt = Date.now();
        const buyer = await this.access.buyer(appKey, request);
        if (!request.siteContext && request.get("x-mosaic-portal-origin")) {
            this.logger.warn(JSON.stringify({ event: "checkout_create_denied", appKey, kind: input.kind, reason: "unauthorized_site_origin" }));
            throw new ForbiddenException("Site is not authorized for this checkout");
        }
        const app = await this.access.application(appKey);
        const site = request.siteContext;
        this.validateStartInput(input);

        if (site) {
            const allowedKinds = site.checkoutKinds ?? ["product"];
            if (!allowedKinds.includes(input.kind)) {
                this.logger.warn(JSON.stringify({ event: "checkout_create_denied", appKey, kind: input.kind, reason: "kind_not_allowed" }));
                throw new ForbiddenException("Site is not authorized for this checkout start kind");
            }
        }
        const grant = await this.access.authorizeV2Checkout(app, {
            site: site ? { origin: site.origin, prefix: site.prefix, clientId: site.clientId, version: site.version } : undefined,
            orderNo: input.kind === "order" ? input.orderNo : undefined,
            sourceOperation: "v2_create",
            checkoutKind: input.kind,
            requireHostedPage: false,
        });

        let createdResult: { session: CommerceCheckout; replayed: boolean };
        if (input.kind === "product") {
            createdResult = await this.createOrRecoverProduct(app, buyer, input.productCode!.toLowerCase(), input.requestId!, site, grant);
        } else if (input.kind === "draft") {
            createdResult = await this.createOrRecoverDraft(app, buyer, input.quoteId!, site, grant);
        } else {
            createdResult = await this.createOrRecoverOrder(app, buyer, input.orderNo!, site, grant);
        }
        const { session, replayed } = createdResult;
        this.logger.debug(JSON.stringify({
            event: "checkout_create",
            appKey,
            kind: input.kind,
            checkoutId: session.sessionId,
            replay: replayed,
            durationMs: Date.now() - startedAt,
        }));

        if (!site && session.source.site) {
            if (!hasHostedBinding(session)) {
                throw new ForbiddenException("Checkout has not been handed off to the primary origin");
            }
            if (app.checkoutPath !== effectiveCheckoutPath(session) || app.publicOrigin !== effectiveCheckoutPublicOrigin(session)) {
                throw new ForbiddenException("Checkout registration changed");
            }
            const resumeGrant = await this.access.authorizeV2Checkout(app, {
                site: {
                    origin: session.source.site.origin,
                    prefix: session.source.site.prefix,
                    clientId: session.source.site.clientId,
                    version: session.source.site.version,
                },
                sessionId: session.sessionId,
                orderNo: session.orderNo ?? undefined,
                sourceOperation: primaryResumeSourceOp(session),
                checkoutKind: session.source.kind,
                requireHostedPage: true,
            });
            const context = this.buildContext(app, buyer, session, undefined, resumeGrant, true);
            return this.buildSnapshot(context);
        }

        const canRead = siteAllowsV2(site, appKey, "GET", `/v2/apps/${appKey}/checkouts/${session.sessionId}`);
        if (!canRead) {
            const expired = Date.parse(session.expiresAt) <= Date.now();
            const effectiveDelegated = intersectStrings(
                intersectStrings(session.source.site?.resourceKeys, grant.resourceKeys),
                grant.delegatedConnections,
            );
            let hasDelegatedTarget = (effectiveDelegated?.length ?? 0) > 0;
            if (hasDelegatedTarget && !expired) {
                if (session.orderNo) {
                    const order = await this.orders.get(appKey, session.orderNo, buyer);
                    const orderConnId = order.quote?.connection.connectionId;
                    const targetUrl = app.checkoutPath ? hostedUrl(app, session.sessionId) : null;
                    const pending = await this.db.read(manager => manager.findOne(CommercePayment, {
                        appKey, orderNo: session.orderNo!, status: "pending",
                    }));
                    const blockedByPending = Boolean(
                        pending && (pending.verification === "review" || !targetUrl || pending.checkoutEntry?.checkoutUrl !== targetUrl),
                    );
                    hasDelegatedTarget = order.status !== "paid" &&
                        order.verification !== "review" &&
                        !blockedByPending &&
                        (!order.quote || Date.parse(order.quote.expiresAt) > Date.now()) &&
                        (!orderConnId || !effectiveDelegated || effectiveDelegated.includes(orderConnId));
                } else if (session.quoteId) {
                    const savedQuote = await this.db.read(manager => manager.findOne(CommerceQuote, {
                        appKey, quoteId: session.quoteId!, realmKey: buyer.realmKey, userId: buyer.userId,
                    }));
                    hasDelegatedTarget = Boolean(
                        savedQuote &&
                        (session.source.kind === "product" || Date.parse(savedQuote.snapshot.expiresAt) > Date.now()) &&
                        (!effectiveDelegated || effectiveDelegated.includes(savedQuote.snapshot.connection.connectionId)),
                    );
                } else if (session.source.kind === "product") {
                    const cached = await this.channels.listCheckoutChannelsCached(appKey, session.productCode, effectiveDelegated);
                    hasDelegatedTarget = Boolean(cached && await this.hasReadyChannel(cached.channels));
                }
            }
            const canHandoff = Boolean(
                app.checkoutPath && app.applicationKey && !expired &&
                siteAllowsV2(site, appKey, "POST", `/v2/apps/${appKey}/checkouts/${session.sessionId}/handoff`) &&
                (grant.delegatedOperations?.length ?? 0) > 0 &&
                hasDelegatedTarget,
            );
            const receipt: RestrictedCheckoutReceipt = {
                restricted: true,
                checkoutId: session.sessionId,
                revision: session.revision ?? 1,
                expiresAt: session.expiresAt,
                allowedOperations: canHandoff ? ["handoff"] : [],
            };
            return receipt;
        }

        const context = this.buildContext(app, buyer, session, site, grant, false);
        return this.buildSnapshot(context);
    }

    async get(appKey: string, checkoutId: string, request: CommerceRequest): Promise<CheckoutSnapshot> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_read");
        return this.buildSnapshot(context);
    }

    async quote(appKey: string, checkoutId: string, request: CommerceRequest, input: V2CheckoutQuoteDto): Promise<CheckoutSnapshot> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_quote");
        const { session, buyer, app } = context;
        if (!context.allowedOps.has("quote")) throw new ForbiddenException("Quote operation is not authorized");
        if (session.source.kind !== "product" || session.orderNo) {
            throw new ConflictException("Checkout terms already fixed");
        }
        this.assertUnexpired(session);
        this.assertRevision(session, input.expectedRevision);
        const { expectedRevision, ...quoteInput } = input;
        const quote = await this.channels.createQuote(
            app.appKey, session.productCode, buyer, quoteInput, context.allowedConnections, session.sessionId,
        );
        const nextRevision = (session.revision ?? 1) + 1;
        const updated = await this.db.storefrontWrite(manager => manager.update(CommerceCheckout, {
            sessionId: session.sessionId,
            orderNo: IsNull(),
            revision: expectedRevision,
        }, { quoteId: quote.quoteId, revision: nextRevision }));
        if (!updated.affected) {
            throw new CommerceBuyerError("revision_conflict", "Checkout changed while selecting quote");
        }
        const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
        return this.buildSnapshot({ ...context, session: refreshed });
    }

    async confirm(appKey: string, checkoutId: string, request: CommerceRequest, input: V2CheckoutConfirmDto): Promise<CheckoutSnapshot> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_confirm");
        const { session, buyer, app } = context;
        if (!context.allowedOps.has("confirm")) throw new ForbiddenException("Confirm operation is not authorized");

        // Replay order: verify identity & permissions first (done in resolve), then recognize already-confirmed same quote!
        if (session.orderNo) {
            const existingOrder = await this.orders.get(app.appKey, session.orderNo, buyer);
            if (existingOrder.quote?.quoteId === input.quoteId || session.quoteId === input.quoteId) {
                return this.buildSnapshot(context);
            }
            throw new ConflictException("Checkout already confirmed a different quote");
        }

        this.assertUnexpired(session);
        this.assertRevision(session, input.expectedRevision);
        if (session.quoteId !== input.quoteId) {
            throw new CommerceBuyerError("quote_changed", "Confirm the current checkout quote");
        }
        const quote = await this.db.read(manager => manager.findOne(CommerceQuote, {
            appKey: app.appKey, quoteId: input.quoteId, realmKey: buyer.realmKey, userId: buyer.userId,
        }));
        if (!quote) throw new NotFoundException("Quote not found");
        if (session.source.serviceKey) {
            const authorized = await this.access.draftAuthorized(app.appKey, session.source.serviceKey,
                quote.snapshot.pricing.source === "mosaic");
            if (!authorized) throw new ForbiddenException("Transaction service authorization changed");
        }
        const connection = await this.db.read(manager => requireConnection(manager, app.appKey, quote.snapshot.connection.connectionId));
        const plan = await this.evaluateExecution(context, connection, quote.snapshot.productCode);
        if (!plan.available) {
            throw new CommerceBuyerError("checkout_unavailable", "No approved payment execution path is available");
        }

        const requestId = session.source.kind === "draft" ? "transaction:" + input.quoteId : "checkout:" + session.sessionId;
        const prehashedRequestId = session.source.kind === "product" ? session.orderRequestHash ?? undefined : undefined;
        await this.orders.create(app.appKey, buyer, { quoteId: input.quoteId, requestId }, context.allowedConnections, session,
            prehashedRequestId ? { prehashedRequestId } : undefined);
        const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
        return this.buildSnapshot({ ...context, session: refreshed });
    }

    async handoff(appKey: string, checkoutId: string, request: CommerceRequest, input: V2CheckoutHandoffDto): Promise<CheckoutHandoff> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_handoff");
        const { session, app, buyer, site, grant } = context;
        if (!app.checkoutPath || !app.applicationKey) {
            throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is not enabled");
        }
        if (context.isPrimaryResumingForeign) {
            throw new ConflictException("Checkout is already on the hosted primary origin");
        }

        const targetHostedUrl = hostedUrl(app, session.sessionId);
        let fixedConnectionId: string | undefined;
        if (session.orderNo) {
            const order = await this.orders.get(app.appKey, session.orderNo, buyer);
            if (order.status === "paid" || order.verification === "review") {
                throw new ConflictException("Checkout can no longer be handed off");
            }
            if (order.quote && Date.parse(order.quote.expiresAt) <= Date.now()) {
                throw new CommerceBuyerError("checkout_expired", "Quote expired", HttpStatus.CONFLICT);
            }
            fixedConnectionId = order.quote?.connection.connectionId;
            const pending = await this.db.read(manager => manager.findOne(CommercePayment, {
                appKey: app.appKey, orderNo: session.orderNo!, status: "pending",
            }));
            if (pending) {
                if (pending.verification === "review") {
                    throw new ConflictException("Payment is under review");
                }
                if (!pending.checkoutEntry?.checkoutUrl || pending.checkoutEntry.checkoutUrl !== targetHostedUrl) {
                    if (pending.checkoutEntry?.mode === "hosted") {
                        throw new ConflictException("Checkout registration changed");
                    }
                    throw new ConflictException("Resume payment at the original execution origin");
                }
            }
        } else if (session.quoteId) {
            const savedQuote = await this.db.read(manager => manager.findOne(CommerceQuote, {
                appKey: app.appKey, quoteId: session.quoteId!, realmKey: buyer.realmKey, userId: buyer.userId,
            }));
            if (session.source.kind === "draft" && savedQuote && Date.parse(savedQuote.snapshot.expiresAt) <= Date.now()) {
                throw new CommerceBuyerError("checkout_expired", "Quote expired", HttpStatus.CONFLICT);
            }
            if (savedQuote && (session.source.kind === "draft" || Date.parse(savedQuote.snapshot.expiresAt) > Date.now())) {
                fixedConnectionId = savedQuote.snapshot.connection.connectionId;
            }
        }
        if (fixedConnectionId && context.delegatedConnections && !context.delegatedConnections.includes(fixedConnectionId)) {
            throw new ForbiddenException("Connection is not delegated for hosted checkout");
        }
        if (fixedConnectionId) {
            const conn = await this.db.read(manager => manager.findOne(CommerceProviderConnection, {
                appKey: app.appKey, connectionId: fixedConnectionId!,
            }));
            if (!conn) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
            }
            const plan = await this.evaluateExecution(context, conn, session.productCode, session.orderNo ?? undefined);
            if (!plan.available || !plan.executionModes.includes("hosted")) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
            }
        } else if (session.source.kind === "product") {
            if (!app.salesEnabled) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
            }
            const cached = await this.channels.listCheckoutChannelsCached(
                app.appKey,
                session.productCode,
                context.delegatedConnections ?? context.allowedConnections,
            );
            const channelPlans = cached
                ? await Promise.all(cached.channels.map(({ connection }) =>
                    this.evaluateExecution(context, connection, session.productCode)))
                : [];
            if (!channelPlans.some(plan => plan.available && plan.executionModes.includes("hosted"))) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
            }
        }

        // Replay lost handoff response when handoff already persisted and still valid.
        const currentRevision = session.revision ?? 1;
        if (session.handoff && session.handoff.checkoutPath === app.checkoutPath &&
            Date.parse(session.expiresAt) > Date.now() &&
            (input.expectedRevision === currentRevision || input.expectedRevision === currentRevision - 1)) {
            return {
                type: "handoff",
                checkoutId: session.sessionId,
                revision: currentRevision,
                url: targetHostedUrl,
                origin: app.publicOrigin,
                expiresAt: session.expiresAt,
            };
        }

        this.assertUnexpired(session);
        this.assertRevision(session, input.expectedRevision);

        const persisted = await this.persistHandoff(app, session, site, grant, currentRevision, targetHostedUrl);
        return {
            type: "handoff",
            checkoutId: persisted.sessionId,
            revision: persisted.revision ?? currentRevision + 1,
            url: targetHostedUrl,
            origin: app.publicOrigin,
            expiresAt: persisted.expiresAt,
        };
    }

    async pay(appKey: string, checkoutId: string, request: CommerceRequest, input: V2CheckoutPayDto): Promise<CheckoutPayResult> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_pay");
        let { session } = context;
        const { app, buyer, site, grant, currentOrigin } = context;
        const requiredOp: CheckoutOperation = input.retryOf ? "retry" : "pay";
        if (!context.allowedOps.has(requiredOp)) {
            throw new ForbiddenException("Payment operation is not authorized");
        }
        if (!session.orderNo) {
            throw new BadRequestException("Confirm the quote before starting payment");
        }
        const order = await this.orders.get(app.appKey, session.orderNo, buyer);
        if (order.status === "paid") {
            return { snapshot: await this.buildSnapshot(context), action: null };
        }

        this.assertUnexpired(session);
        const connectionId = order.quote?.connection.connectionId;
        if (!connectionId) throw new ConflictException("Order has no payment connection");
        if (context.allowedConnections && !context.allowedConnections.includes(connectionId)) {
            throw new ForbiddenException("Connection outside checkout grant");
        }
        const connection = await this.db.read(manager => requireConnection(manager, app.appKey, connectionId));
        const provider = await this.registry.forConnection(connection);
        const latest = await this.db.read(manager => manager.findOne(CommercePayment, {
            where: { appKey: app.appKey, orderNo: session.orderNo! },
            order: { attempt: "DESC" },
        }));
        const currentRevision = session.revision ?? 1;
        const isConcurrentPendingReplay = Boolean(
            latest?.status === "pending" &&
            currentRevision === input.expectedRevision + 1 &&
            (input.retryOf ? latest.source === input.retryOf : latest.source === "initial"),
        );
        if (input.expectedRevision !== currentRevision && !isConcurrentPendingReplay) {
            throw new CommerceBuyerError("revision_conflict", "Checkout revision mismatch");
        }
        if (latest?.status === "pending" && latest.verification === "review") {
            return { snapshot: await this.buildSnapshot(context), action: null };
        }
        if (!input.retryOf && latest?.status === "failed") {
            return { snapshot: await this.buildSnapshot(context), action: null };
        }

        const preference = input.preference ?? "auto";
        const hostedEntryUrl = app.checkoutPath ? hostedUrl(app, session.sessionId) : null;
        const pendingHosted = latest?.status === "pending" && (
            latest.checkoutEntry?.mode === "hosted" ||
            (Boolean(hostedEntryUrl) && latest.checkoutEntry?.checkoutUrl === hostedEntryUrl)
        );
        const pendingSamePage = latest?.status === "pending" && latest.checkoutEntry?.mode === "same_page";

        // Rule 1: Existing pending attempt keeps its originally bound execution mode & origin.
        if (pendingHosted) {
            if (!site && currentOrigin === app.publicOrigin) {
                // Primary origin directly executes the reserved hosted attempt; never loops back to handoff!
                if (!hostedEntryUrl) {
                    throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
                }
                return this.executeBoundAttempt(context, connection, provider, "hosted", hostedEntryUrl, input.retryOf, false);
            }
            // Foreign mapped site can only return the original valid handoff link (never provider action data).
            if (order.quote && Date.parse(order.quote.expiresAt) <= Date.now()) {
                throw new CommerceBuyerError("checkout_expired", "Quote expired", HttpStatus.CONFLICT);
            }
            if (!context.canHandoff || (context.delegatedConnections && !context.delegatedConnections.includes(connectionId))) {
                this.logger.warn(JSON.stringify({
                    event: "checkout_pay_denied",
                    appKey: app.appKey,
                    checkoutId: session.sessionId,
                    reason: "hosted_delegation_denied",
                }));
                throw new ForbiddenException("Connection is not delegated for hosted checkout");
            }
            if (!hostedEntryUrl || !hasHostedBinding(session) ||
                app.checkoutPath !== effectiveCheckoutPath(session) ||
                app.publicOrigin !== effectiveCheckoutPublicOrigin(session)) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is unavailable");
            }
            await this.access.authorizeV2Checkout(app, {
                site: session.source.site
                    ? {
                        origin: session.source.site.origin,
                        prefix: session.source.site.prefix,
                        clientId: session.source.site.clientId,
                        version: session.source.site.version,
                    }
                    : undefined,
                sessionId: session.sessionId,
                orderNo: session.orderNo,
                connectionId,
                sourceOperation: "v2_handoff",
                checkoutKind: session.source.kind,
                requireHostedPage: true,
            });
            const action: CheckoutPayAction = {
                type: "handoff",
                checkoutId: session.sessionId,
                url: hostedEntryUrl,
                origin: app.publicOrigin,
                expiresAt: session.expiresAt,
                orderNo: session.orderNo,
                paymentId: latest!.paymentId,
            };
            return { snapshot: await this.buildSnapshot(context), action };
        }
        if (pendingSamePage) {
            const boundOrigin = paymentExecutionOrigin(latest!.checkoutEntry);
            if (boundOrigin !== currentOrigin) {
                this.logger.warn(JSON.stringify({
                    event: "checkout_pay_denied",
                    appKey: app.appKey,
                    checkoutId: session.sessionId,
                    reason: "execution_origin_mismatch",
                }));
                throw new ConflictException("Resume payment at the original execution origin");
            }
            const boundUrl = latest!.checkoutEntry?.recoveryUrl ?? latest!.checkoutEntry?.checkoutUrl ?? currentOrigin;
            return this.executeBoundAttempt(context, connection, provider, "same_page", boundUrl, input.retryOf, false);
        }
        if (latest?.status === "pending") {
            const boundOrigin = paymentExecutionOrigin(latest.checkoutEntry);
            if (boundOrigin && boundOrigin !== currentOrigin) {
                this.logger.warn(JSON.stringify({
                    event: "checkout_pay_denied",
                    appKey: app.appKey,
                    checkoutId: session.sessionId,
                    reason: "execution_origin_mismatch",
                }));
                throw new ConflictException("Resume payment at the original execution origin");
            }
            if (!latest.checkoutEntry?.checkoutUrl) {
                const result = await this.payments.pay(app.appKey, session.orderNo!, buyer, input.retryOf, site);
                const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
                const snapshot = await this.buildSnapshot({ ...context, session: refreshed });
                const action = this.toV2Action(refreshed, result, connection, provider, currentOrigin);
                return { snapshot, action };
            }
            const boundMode: CheckoutExecutionMode = latest.checkoutEntry.mode ?? "redirect";
            const boundUrl = latest.checkoutEntry.recoveryUrl ?? latest.checkoutEntry.checkoutUrl;
            return this.executeBoundAttempt(context, connection, provider, boundMode, boundUrl, input.retryOf, false);
        }

        // Rule 2: Choose execution mode for a fresh attempt (or explicit retryOf).
        const plan = await this.evaluateExecution(context, connection, order.product.productCode, order.orderNo);
        if (!plan.available) {
            throw new CommerceBuyerError("checkout_unavailable", "No approved payment execution path is available");
        }

        let chosen: CheckoutExecutionMode;
        if (preference === "hosted") {
            if (!plan.executionModes.includes("hosted")) {
                throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is not available");
            }
            chosen = "hosted";
        } else if (plan.executionModes.includes("automatic")) {
            chosen = "automatic";
        } else if (plan.executionModes.includes("same_page")) {
            chosen = "same_page";
        } else if (plan.executionModes.includes("redirect")) {
            chosen = "redirect";
        } else if (plan.executionModes.includes("hosted")) {
            chosen = "hosted";
        } else {
            throw new CommerceBuyerError("checkout_unavailable", "No approved payment execution path is available");
        }

        if (chosen === "hosted") {
            if (context.delegatedConnections && !context.delegatedConnections.includes(connectionId)) {
                throw new ForbiddenException("Connection is not delegated for hosted checkout");
            }
            const handoffUpdate = hasHostedBinding(session)
                ? undefined
                : this.buildHandoffUpdate(app, session, site, grant);
            const checkoutUpdate: CheckoutExecution["checkoutUpdate"] = {
                sessionId: session.sessionId,
                expectedRevision: currentRevision,
                ...(handoffUpdate ?? {}),
            };
            const execution = this.buildPaymentExecution(
                context, "hosted", hostedUrl(app, session.sessionId), true, connectionId, checkoutUpdate,
            );
            await execution.verify();
            const confirmed = await this.payments.pay(app.appKey, session.orderNo!, buyer, input.retryOf, site, execution);
            const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
            const snapshot = await this.buildSnapshot({ ...context, session: refreshed });
            if (confirmed.status === "paid" || confirmed.verification === "review" || confirmed.payment?.status !== "pending") {
                return { snapshot, action: null };
            }
            return {
                snapshot,
                action: {
                    type: "handoff",
                    checkoutId: refreshed.sessionId,
                    url: hostedUrl(app, refreshed.sessionId),
                    origin: app.publicOrigin,
                    expiresAt: refreshed.expiresAt,
                    orderNo: session.orderNo!,
                    paymentId: confirmed.payment.paymentId,
                },
            };
        }

        const recoveryUrl = chosen === "same_page"
            ? plan.samePageRecoveryUrl ?? currentOrigin
            : currentOrigin;
        return this.executeBoundAttempt(context, connection, provider, chosen, recoveryUrl, input.retryOf, true);
    }

    async refresh(appKey: string, checkoutId: string, request: CommerceRequest): Promise<CheckoutSnapshot> {
        const context = await this.resolve(appKey, checkoutId, request, "v2_refresh");
        if (!context.allowedOps.has("refresh")) {
            throw new ForbiddenException("Refresh operation is not authorized");
        }
        const { session, app } = context;
        if (session.orderNo) {
            const pending = await this.db.read(manager => manager.findOne(CommercePayment, {
                appKey: app.appKey, orderNo: session.orderNo!, status: "pending",
            }));
            if (pending && (pending.externalRef || pending.providerCreationStartedAt) && pending.verification !== "review") {
                await this.coalescedReconcile(session.sessionId, app.appKey, session.orderNo);
            }
        }
        const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
        return this.buildSnapshot({ ...context, session: refreshed });
    }

    async finish(
        appKey: string,
        checkoutId: string,
        request: CommerceRequest,
        input: V2CheckoutFinishDto,
        cancel: boolean,
    ): Promise<CheckoutSnapshot> {
        const op: CheckoutSourceOperation = cancel ? "v2_cancel" : "v2_complete";
        const requiredOp: CheckoutOperation = cancel ? "cancel" : "complete";
        const context = await this.resolve(appKey, checkoutId, request, op);
        if (!context.allowedOps.has(requiredOp)) {
            throw new ForbiddenException("Checkout action is not authorized");
        }
        const { session, app, buyer, currentOrigin } = context;
        if (!session.orderNo) {
            throw new BadRequestException("Checkout has no payment");
        }
        const payment = await this.db.read(manager => manager.findOne(CommercePayment, {
            appKey: app.appKey, orderNo: session.orderNo!, paymentId: input.paymentId,
        }));
        if (!payment) throw new NotFoundException("Checkout payment not found");
        if (payment.verification === "review") {
            throw new ConflictException("Payment is under review");
        }
        if (!cancel && payment.status === "succeeded") {
            return this.buildSnapshot(context);
        }
        if (!cancel && payment.status === "failed") {
            throw new ConflictException("Payment has already failed");
        }
        if (cancel && payment.status === "failed") {
            return this.buildSnapshot(context);
        }
        if (cancel && payment.status === "succeeded") {
            throw new ConflictException("Payment has already succeeded");
        }
        this.assertRevision(session, input.expectedRevision);
        const boundOrigin = paymentExecutionOrigin(payment.checkoutEntry);
        if (boundOrigin && boundOrigin !== currentOrigin) {
            this.logger.warn(JSON.stringify({
                event: "checkout_finish_denied",
                appKey: app.appKey,
                checkoutId: session.sessionId,
                reason: "execution_origin_mismatch",
            }));
            throw new ForbiddenException("Finish checkout on the bound execution origin");
        }
        if (!cancel) {
            const order = await this.orders.get(app.appKey, session.orderNo, buyer);
            if (payment.mode !== "mock" || order.quote?.connection.capability) {
                throw new ConflictException("Direct completion is only available for isolated mock payments");
            }
        }
        const expectedCheckoutUrl = payment.checkoutEntry?.checkoutUrl;
        await this.payments.checkout(
            app.appKey,
            session.orderNo,
            input.paymentId,
            buyer,
            cancel,
            expectedCheckoutUrl,
            context.allowedConnections,
        );
        const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
        return this.buildSnapshot({ ...context, session: refreshed });
    }

    /**
     * Clears ephemeral quote/handoff data on expired checkouts that never created an order,
     * while preserving deduplication keys and never touching records linked to orders or payments.
     */
    async pruneExpiredUnconfirmedCheckouts(cutoffIso: string = new Date().toISOString()): Promise<{ pruned: number }> {
        return this.db.transaction(async manager => {
            const expiredRows = await manager.createQueryBuilder(CommerceCheckout, "checkout")
                .where("checkout.orderNo IS NULL")
                .andWhere("checkout.expiresAt <= :cutoff", { cutoff: cutoffIso })
                .andWhere("(checkout.quoteId IS NOT NULL OR checkout.handoff IS NOT NULL OR checkout.source LIKE :pathPattern)", {
                    pathPattern: '%"checkoutPath":"/%',
                })
                .take(200)
                .getMany();
            const candidates = expiredRows.filter(
                row => row.quoteId !== null || row.handoff !== null || Boolean(row.source?.checkoutPath),
            );
            let pruned = 0;
            for (const row of candidates) {
                const nextSource = row.source?.checkoutPath ? { ...row.source, checkoutPath: null } : undefined;
                const result = await manager.update(CommerceCheckout, { sessionId: row.sessionId, orderNo: null }, {
                    quoteId: null,
                    handoff: null,
                    ...(nextSource ? { source: nextSource } : {}),
                });
                pruned += result.affected ?? 0;
            }
            return { pruned };
        });
    }

    private async executeBoundAttempt(
        context: ResolvedContext,
        connection: CommerceProviderConnection,
        provider: PaymentProvider,
        mode: CheckoutExecutionMode,
        boundUrl: string,
        retryOf?: string,
        bumpRevision = false,
    ): Promise<CheckoutPayResult> {
        const { app, session, buyer, site, currentOrigin } = context;
        const checkoutUpdate: CheckoutExecution["checkoutUpdate"] | undefined = bumpRevision
            ? { sessionId: session.sessionId, expectedRevision: session.revision ?? 1 }
            : undefined;
        const execution = this.buildPaymentExecution(context, mode, boundUrl, false, connection.connectionId, checkoutUpdate);
        const result = await this.payments.pay(app.appKey, session.orderNo!, buyer, retryOf, site, execution);
        const refreshed = await this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
        const snapshot = await this.buildSnapshot({ ...context, session: refreshed });
        const action = this.toV2Action(refreshed, result, connection, provider, currentOrigin);
        return { snapshot, action };
    }

    private toV2Action(
        session: CommerceCheckout,
        result: OrderVerification & { checkout?: CheckoutAction },
        connection: CommerceProviderConnection,
        provider: PaymentProvider,
        currentOrigin: string,
    ): CheckoutPayAction | null {
        const raw = result.checkout;
        if (!raw || result.status !== "pending" || result.payment?.status !== "pending" || result.verification === "review") {
            return null;
        }
        const paymentId = result.payment.paymentId;
        const expiresAt = "expiresAt" in raw && raw.expiresAt ? raw.expiresAt : result.quote?.expiresAt ?? session.expiresAt;
        if (!(Date.parse(expiresAt) > Date.now())) return null;

        if (raw.type === "paddle") {
            if (raw.origin !== currentOrigin || !findApprovedExecutionOrigin(connection, raw.origin)) {
                throw new ConflictException("Payment component origin is not approved");
            }
            return {
                type: "paddle",
                checkoutId: session.sessionId,
                orderNo: result.orderNo,
                paymentId,
                expiresAt,
                origin: raw.origin,
                transactionId: raw.transactionId,
                clientToken: raw.clientToken,
                mode: raw.mode,
            };
        }
        if (raw.type === "browser-mf") {
            if (raw.origin !== currentOrigin) {
                throw new ConflictException("Provider component is not approved on this origin");
            }
            return {
                type: "browser-mf",
                checkoutId: session.sessionId,
                orderNo: result.orderNo,
                paymentId,
                expiresAt,
                origin: raw.origin,
                capabilityId: raw.capabilityId,
                contractMajor: raw.contractMajor,
                scope: raw.scope,
                context: raw.context,
            };
        }
        if (raw.type === "redirect") {
            const parsed = new URL(raw.url);
            const trustedOrigin = parsed.origin === connection.checkoutOrigin ||
                (Boolean(provider.preparePayment) && Boolean(findApprovedExecutionOrigin(connection, parsed.origin)));
            if (parsed.protocol !== "https:" || !trustedOrigin ||
                parsed.origin !== raw.origin || parsed.username || parsed.password) {
                throw new ConflictException("Untrusted provider redirect");
            }
            return {
                type: "redirect",
                checkoutId: session.sessionId,
                orderNo: result.orderNo,
                paymentId,
                expiresAt,
                origin: raw.origin,
                url: raw.url,
            };
        }
        if (raw.type === "mock" && raw.execution === "manual" && connection.mode === "mock" && !connection.capability) {
            return {
                type: "mock",
                checkoutId: session.sessionId,
                orderNo: result.orderNo,
                paymentId,
                expiresAt,
                origin: currentOrigin,
                execution: "manual",
                cancelable: typeof provider.closeCheckout === "function",
            };
        }
        return null;
    }

    private buildPaymentExecution(
        context: ResolvedContext,
        mode: CheckoutExecutionMode,
        url: string,
        handoff: boolean,
        connectionId?: string,
        checkoutUpdate?: CheckoutExecution["checkoutUpdate"],
    ): CheckoutExecution {
        const { app, session, site, currentOrigin } = context;
        const executionOrigin = mode === "hosted" ? app.publicOrigin : currentOrigin;
        const sourceEntry = site
            ? { origin: site.origin, prefix: site.prefix, clientId: site.clientId }
            : { origin: app.publicOrigin, prefix: app.shopPath ?? app.checkoutPath ?? "/" };
        return {
            url,
            handoff,
            mode,
            executionOrigin,
            checkoutId: session.sessionId,
            source: sourceEntry,
            ...(checkoutUpdate ? { checkoutUpdate } : {}),
            verify: async () => {
                this.assertUnexpired(session);
                await this.access.authorizeV2Checkout(app, {
                    site: session.source.site
                        ? {
                            origin: session.source.site.origin,
                            prefix: session.source.site.prefix,
                            clientId: session.source.site.clientId,
                            version: session.source.site.version,
                        }
                        : undefined,
                    sessionId: session.sessionId,
                    orderNo: session.orderNo ?? undefined,
                    connectionId,
                    sourceOperation: handoff
                        ? "v2_handoff"
                        : context.isPrimaryResumingForeign
                            ? primaryResumeSourceOp(session)
                            : "v2_pay",
                    checkoutKind: session.source.kind,
                    requireHostedPage: mode === "hosted",
                });
            },
        };
    }

    private buildHandoffUpdate(
        app: CommerceAppRecord,
        session: CommerceCheckout,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
    ): { handoff: CheckoutHandoffBinding; source: CheckoutSource } {
        if (!app.checkoutPath || !app.applicationKey) {
            throw new CommerceBuyerError("checkout_unavailable", "Hosted checkout is not enabled");
        }
        const delegatedOperations: CheckoutOperation[] = site
            ? [...(grant.delegatedOperations ?? [])]
            : defaultOpsForKind(session.source.kind);
        if (!delegatedOperations.length) {
            throw new ForbiddenException("Site has no delegated checkout operations");
        }
        const delegatedConnections = site
            ? intersectStrings(
                intersectStrings(session.source.site?.resourceKeys, grant.resourceKeys),
                grant.delegatedConnections,
            )
            : undefined;
        if (site && (!delegatedConnections || !delegatedConnections.length)) {
            throw new ForbiddenException("Site has no delegated payment connections");
        }
        const handoff: CheckoutHandoffBinding = {
            checkoutPath: app.checkoutPath,
            publicOrigin: app.publicOrigin,
            applicationKey: app.applicationKey,
            checkoutReturnPath: app.checkoutReturnPath ?? undefined,
            checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            delegatedOperations,
            ...(delegatedConnections ? { delegatedConnections } : {}),
            ...(site?.version !== undefined ? { sourceVersion: site.version } : {}),
            originProtocol: "v2",
            issuedAt: new Date().toISOString(),
            expiresAt: session.expiresAt,
        };
        const source: CheckoutSource = {
            ...session.source,
            publicOrigin: app.publicOrigin,
            applicationKey: app.applicationKey,
            checkoutPath: app.checkoutPath,
            checkoutReturnPath: app.checkoutReturnPath ?? undefined,
            checkoutReturnBinding: app.checkoutReturnBinding ?? undefined,
            shopPath: app.shopPath ?? undefined,
        };
        return { handoff, source };
    }

    private async persistHandoff(
        app: CommerceAppRecord,
        session: CommerceCheckout,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
        expectedRevision: number,
        targetHostedUrl: string,
    ): Promise<CommerceCheckout> {
        const { handoff, source } = this.buildHandoffUpdate(app, session, site, grant);
        const nextRevision = expectedRevision + 1;
        await this.db.storefrontWrite(async manager => {
            if (session.orderNo) {
                const order = await manager.findOne(CommerceOrder, { appKey: app.appKey, orderNo: session.orderNo });
                if (order?.status === "paid") {
                    throw new ConflictException("Checkout can no longer be handed off");
                }
                const pending = await manager.findOne(CommercePayment, {
                    appKey: app.appKey, orderNo: session.orderNo, status: "pending",
                });
                if (pending) {
                    if (pending.verification === "review") {
                        throw new ConflictException("Payment is under review");
                    }
                    if (!pending.checkoutEntry?.checkoutUrl || pending.checkoutEntry.checkoutUrl !== targetHostedUrl) {
                        if (pending.checkoutEntry?.mode === "hosted") {
                            throw new ConflictException("Checkout registration changed");
                        }
                        throw new ConflictException("Resume payment at the original execution origin");
                    }
                }
            }
            const updated = await manager.update(CommerceCheckout, {
                sessionId: session.sessionId,
                revision: expectedRevision,
            }, { handoff, source, revision: nextRevision });
            if (!updated.affected) {
                throw new CommerceBuyerError("revision_conflict", "Checkout changed while issuing handoff");
            }
        });
        return this.db.read(manager => manager.findOneOrFail(CommerceCheckout, { sessionId: session.sessionId }));
    }

    private async createOrRecoverProduct(
        app: CommerceAppRecord,
        buyer: Buyer,
        productCode: string,
        requestId: string,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
    ): Promise<{ session: CommerceCheckout; replayed: boolean }> {
        const { appKey } = app;
        const requestKey = checkoutRequestKey(appKey, buyer, "product", requestId);
        const orderRequestHash = orderRequestDigest(requestId);
        const find = () => this.db.read(async manager => {
            const byKey = await manager.findOne(CommerceCheckout, { requestKey });
            if (byKey) return byKey;
            return manager.findOne(CommerceCheckout, {
                appKey, realmKey: buyer.realmKey, userId: buyer.userId, orderRequestHash,
            });
        });
        let existing = await find();
        const existingOrder = await this.db.read(manager => manager.findOne(CommerceOrder, {
            appKey, realmKey: buyer.realmKey, userId: buyer.userId, requestId: orderRequestHash,
        }));
        if (existing) {
            if (existingOrder && existing.orderNo && existingOrder.orderNo !== existing.orderNo) {
                this.logger.warn(JSON.stringify({
                    event: "checkout_historical_conflict",
                    appKey,
                    checkoutId: existing.sessionId,
                    existingOrderNo: existing.orderNo,
                    conflictingOrderNo: existingOrder.orderNo,
                }));
                throw new ConflictException("Conflicting historical order records detected");
            }
            this.assertProductReplayMatches(existing, productCode, site);
            return { session: existing, replayed: true };
        }
        if (existingOrder) {
            const byOrder = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo: existingOrder.orderNo }));
            if (byOrder) {
                this.assertProductReplayMatches(byOrder, productCode, site);
                return { session: byOrder, replayed: true };
            }
            if (existingOrder.kind === "subscription_renewal" || existingOrder.product.productCode !== productCode) {
                throw new ConflictException("Checkout request already used");
            }
            if (grant.resourceKeys) {
                const orderQuote = await this.db.read(manager => manager.findOne(CommerceQuote, {
                    appKey, quoteId: existingOrder.quoteId, realmKey: buyer.realmKey, userId: buyer.userId,
                }));
                if (!orderQuote || !grant.resourceKeys.includes(orderQuote.snapshot.connection.connectionId)) {
                    throw new ForbiddenException("Connection outside site grant");
                }
            }
            const now = new Date();
            const source = this.buildSource(app, "product", site, grant);
            const attached: CommerceCheckout = {
                sessionId: randomUUID(), appKey, realmKey: buyer.realmKey, userId: buyer.userId,
                requestKey, productCode, source, quoteId: existingOrder.quoteId, orderNo: existingOrder.orderNo,
                expiresAt: new Date(now.getTime() + CHECKOUT_LIFETIME_MS).toISOString(),
                revision: 1, createdAt: now.toISOString(),
                fingerprint: purchaseFingerprint("product", productCode, source),
                orderRequestHash, handoff: null,
            };
            try {
                await this.db.storefrontWrite(manager => manager.insert(CommerceCheckout, attached));
                return { session: attached, replayed: true };
            } catch (error) {
                if (!isUniqueViolation(error)) throw error;
                const raced = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo: existingOrder.orderNo }))
                    ?? await find();
                if (!raced) throw error;
                this.assertProductReplayMatches(raced, productCode, site);
                return { session: raced, replayed: true };
            }
        }

        if (!app.salesEnabled) {
            throw new CommerceBuyerError("channel_unavailable", "Application sales are paused");
        }
        const cached = await this.channels.listCheckoutChannelsCached(appKey, productCode, grant.resourceKeys);
        if (!cached || !await this.hasReadyChannel(cached.channels)) {
            throw new NotFoundException("Checkout product unavailable");
        }
        const now = new Date();
        const source = this.buildSource(app, "product", site, grant);
        const created: CommerceCheckout = {
            sessionId: randomUUID(), appKey, realmKey: buyer.realmKey, userId: buyer.userId,
            requestKey, productCode, source, quoteId: null, orderNo: null,
            expiresAt: new Date(now.getTime() + CHECKOUT_LIFETIME_MS).toISOString(),
            revision: 1, createdAt: now.toISOString(),
            fingerprint: purchaseFingerprint("product", productCode, source),
            orderRequestHash, handoff: null,
        };
        try {
            await this.db.storefrontWrite(manager => manager.insert(CommerceCheckout, created));
            return { session: created, replayed: false };
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            existing = await find();
            if (!existing) throw new ConflictException("Checkout request already used");
            this.assertProductReplayMatches(existing, productCode, site);
            return { session: existing, replayed: true };
        }
    }

    private async hasReadyChannel(channels: { connection: CommerceProviderConnection }[]) {
        for (const { connection } of channels) {
            if (await this.channels.assertSalesRelease(connection).then(() => true, () => false)) return true;
        }
        return false;
    }

    private async createOrRecoverDraft(
        app: CommerceAppRecord,
        buyer: Buyer,
        quoteId: string,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
    ): Promise<{ session: CommerceCheckout; replayed: boolean }> {
        const { appKey } = app;
        const quote = await this.db.read(manager => manager.findOne(CommerceQuote, {
            appKey, quoteId, realmKey: buyer.realmKey, userId: buyer.userId,
        }));
        if (!quote?.externalPurchase) throw new NotFoundException("Transaction draft not found");
        if (grant.resourceKeys && !grant.resourceKeys.includes(quote.snapshot.connection.connectionId)) {
            throw new ForbiddenException("Connection outside site grant");
        }
        const draftKey = checkoutRequestKey(appKey, buyer, "draft", quoteId, quote.externalPurchase.businessServiceKey);
        const find = () => this.db.read(async manager => {
            if (quote.checkoutSessionId) {
                const byId = await manager.findOne(CommerceCheckout, { sessionId: quote.checkoutSessionId });
                if (byId) return byId;
            }
            return manager.findOne(CommerceCheckout, { requestKey: draftKey });
        });
        let existing = await find();
        if (existing) {
            this.assertCallerOwnsExisting(existing, site);
            if (!existing.orderNo) {
                const authorized = await this.db.read(manager => this.orders.externalDraftAuthorized(quote, manager));
                if (!authorized) {
                    this.logger.warn(JSON.stringify({
                        event: "checkout_draft_auth_revoked",
                        appKey,
                        checkoutId: existing.sessionId,
                        serviceKey: quote.externalPurchase.businessServiceKey,
                    }));
                    throw new ForbiddenException("Transaction service authorization changed");
                }
            }
            return { session: existing, replayed: true };
        }
        const authorized = await this.db.read(manager => this.orders.externalDraftAuthorized(quote, manager));
        if (!authorized) throw new ForbiddenException("Transaction service authorization changed");
        const existingOrder = await this.db.read(manager => manager.findOne(CommerceOrder, { appKey, quoteId }));
        if (existingOrder) {
            if (existingOrder.userId !== buyer.userId || existingOrder.realmKey !== buyer.realmKey) {
                throw new NotFoundException("Transaction draft not found");
            }
            const byOrder = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo: existingOrder.orderNo }));
            if (byOrder) {
                this.assertCallerOwnsExisting(byOrder, site);
                return { session: byOrder, replayed: true };
            }
            const now = new Date();
            const source = this.buildSource(app, "draft", site, grant, quote.externalPurchase.businessServiceKey);
            const attached: CommerceCheckout = {
                sessionId: randomUUID(), appKey, realmKey: buyer.realmKey, userId: buyer.userId,
                requestKey: draftKey, productCode: quote.snapshot.productCode, source, quoteId, orderNo: existingOrder.orderNo,
                expiresAt: quote.snapshot.expiresAt, revision: 1, createdAt: now.toISOString(),
                fingerprint: purchaseFingerprint("draft", quoteId, source),
                orderRequestHash: null, handoff: null,
            };
            try {
                await this.db.storefrontWrite(manager => manager.insert(CommerceCheckout, attached));
                return { session: attached, replayed: true };
            } catch (error) {
                if (!isUniqueViolation(error)) throw error;
                const raced = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo: existingOrder.orderNo }));
                if (!raced) throw error;
                this.assertCallerOwnsExisting(raced, site);
                return { session: raced, replayed: true };
            }
        }
        if (Date.parse(quote.snapshot.expiresAt) <= Date.now()) {
            throw new CommerceBuyerError("checkout_expired", "Quote expired");
        }
        const now = new Date();
        const source = this.buildSource(app, "draft", site, grant, quote.externalPurchase.businessServiceKey);
        const session: CommerceCheckout = {
            sessionId: randomUUID(), appKey, realmKey: buyer.realmKey, userId: buyer.userId,
            requestKey: draftKey, productCode: quote.snapshot.productCode, source, quoteId, orderNo: null,
            expiresAt: new Date(Math.max(now.getTime() + CHECKOUT_LIFETIME_MS, Date.parse(quote.snapshot.expiresAt))).toISOString(),
            revision: 1, createdAt: now.toISOString(),
            fingerprint: purchaseFingerprint("draft", quoteId, source),
            orderRequestHash: null, handoff: null,
        };
        try {
            await this.db.storefrontWrite(async manager => {
                await manager.insert(CommerceCheckout, session);
                const claimed = await manager.update(CommerceQuote, {
                    appKey, quoteId, userId: buyer.userId, realmKey: buyer.realmKey, checkoutSessionId: IsNull(),
                }, { checkoutSessionId: session.sessionId });
                if (!claimed.affected || await manager.findOne(CommerceOrder, { appKey, quoteId })) {
                    throw new ConflictException("Transaction draft already used");
                }
            });
            return { session, replayed: false };
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            existing = await find();
            if (!existing) throw new ConflictException("Transaction draft already used");
            this.assertCallerOwnsExisting(existing, site);
            return { session: existing, replayed: true };
        }
    }

    private async createOrRecoverOrder(
        app: CommerceAppRecord,
        buyer: Buyer,
        orderNo: string,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
    ): Promise<{ session: CommerceCheckout; replayed: boolean }> {
        const { appKey } = app;
        const order = await this.orders.get(appKey, orderNo, buyer);
        if (order.kind === "subscription_renewal") {
            throw new ConflictException("Subscription renewals are collected by the provider");
        }
        if (grant.resourceKeys && order.quote?.connection.connectionId &&
            !grant.resourceKeys.includes(order.quote.connection.connectionId)) {
            throw new ForbiddenException("Connection outside site grant");
        }
        const existing = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo }));
        if (existing) {
            this.assertCallerOwnsExisting(existing, site);
            return { session: existing, replayed: true };
        }
        const now = new Date();
        const source = this.buildSource(app, "order", site, grant);
        const session: CommerceCheckout = {
            sessionId: randomUUID(), appKey, realmKey: buyer.realmKey, userId: buyer.userId,
            requestKey: checkoutRequestKey(appKey, buyer, "order", orderNo),
            productCode: order.product.productCode, source, quoteId: order.quote?.quoteId ?? null, orderNo,
            expiresAt: new Date(now.getTime() + CHECKOUT_LIFETIME_MS).toISOString(),
            revision: 1, createdAt: now.toISOString(),
            fingerprint: purchaseFingerprint("order", orderNo, source),
            orderRequestHash: null, handoff: null,
        };
        try {
            await this.db.storefrontWrite(manager => manager.insert(CommerceCheckout, session));
            return { session, replayed: false };
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            const raced = await this.db.read(manager => manager.findOne(CommerceCheckout, { appKey, orderNo }));
            if (!raced) throw error;
            this.assertCallerOwnsExisting(raced, site);
            return { session: raced, replayed: true };
        }
    }

    private async resolve(
        appKey: string,
        checkoutId: string,
        request: CommerceRequest,
        op: CheckoutSourceOperation,
    ): Promise<ResolvedContext> {
        const buyer = await this.access.buyer(appKey, request);
        if (!request.siteContext && request.get("x-mosaic-portal-origin")) {
            this.logger.warn(JSON.stringify({ event: "checkout_resolve_denied", appKey, checkoutId, op, reason: "unauthorized_site_origin" }));
            throw new ForbiddenException("Site is not authorized for this checkout");
        }
        const app = await this.access.application(appKey);
        const session = await this.db.read(manager => manager.findOne(CommerceCheckout, {
            sessionId: checkoutId, appKey, realmKey: buyer.realmKey, userId: buyer.userId,
        }));
        if (!session) throw new NotFoundException("Checkout not found");
        const site = request.siteContext;

        if (site) {
            if (!session.source.site || !siteIdentityMatches(session.source.site, site) ||
                (session.source.site.version !== undefined && session.source.site.version !== site.version)) {
                this.logger.warn(JSON.stringify({ event: "checkout_resolve_denied", appKey, checkoutId, op, reason: "site_identity_mismatch" }));
                throw new ForbiddenException("Checkout belongs to another site");
            }
            const grant = await this.access.authorizeV2Checkout(app, {
                site: { origin: site.origin, prefix: site.prefix, clientId: site.clientId, version: site.version },
                sessionId: checkoutId,
                orderNo: session.orderNo ?? undefined,
                sourceOperation: op,
                checkoutKind: session.source.kind,
                requireHostedPage: op === "v2_handoff",
            });
            await this.assertDraftStillAuthorized(app, buyer, session);
            return this.buildContext(app, buyer, session, site, grant, false);
        }

        // Primary origin resuming a mapped-site checkout requires persisted handoff delegation.
        if (session.source.site) {
            if (!hasHostedBinding(session)) {
                throw new ForbiddenException("Checkout has not been handed off to the primary origin");
            }
            if (app.checkoutPath !== effectiveCheckoutPath(session) || app.publicOrigin !== effectiveCheckoutPublicOrigin(session)) {
                throw new ForbiddenException("Checkout registration changed");
            }
            const grant = await this.access.authorizeV2Checkout(app, {
                site: {
                    origin: session.source.site.origin,
                    prefix: session.source.site.prefix,
                    clientId: session.source.site.clientId,
                    version: session.source.site.version,
                },
                sessionId: checkoutId,
                orderNo: session.orderNo ?? undefined,
                sourceOperation: primaryResumeSourceOp(session),
                checkoutKind: session.source.kind,
                requireHostedPage: true,
            });
            await this.assertDraftStillAuthorized(app, buyer, session);
            return this.buildContext(app, buyer, session, undefined, grant, true);
        }

        // Primary origin accessing a primary-origin checkout.
        const hostedBound = hasHostedBinding(session);
        if (hostedBound && app.checkoutPath !== effectiveCheckoutPath(session) &&
            !["v2_read", "v2_refresh"].includes(op)) {
            throw new ForbiddenException("Checkout registration changed");
        }
        const grant = await this.access.authorizeV2Checkout(app, {
            sessionId: checkoutId,
            orderNo: session.orderNo ?? undefined,
            sourceOperation: op,
            checkoutKind: session.source.kind,
            requireHostedPage: op === "v2_handoff",
        });
        await this.assertDraftStillAuthorized(app, buyer, session);
        return this.buildContext(app, buyer, session, undefined, grant, false);
    }

    private async assertDraftStillAuthorized(app: CommerceAppRecord, buyer: Buyer, session: CommerceCheckout): Promise<void> {
        if (session.source.kind !== "draft" || session.orderNo || !session.source.serviceKey || !session.quoteId) {
            return;
        }
        const draftQuote = await this.db.read(manager => manager.findOne(CommerceQuote, {
            appKey: app.appKey, quoteId: session.quoteId!, realmKey: buyer.realmKey, userId: buyer.userId,
        }));
        if (!draftQuote) return;
        const authorized = await this.access.draftAuthorized(
            app.appKey,
            session.source.serviceKey,
            draftQuote.snapshot.pricing.source === "mosaic",
        );
        if (!authorized) {
            this.logger.warn(JSON.stringify({
                event: "checkout_draft_auth_revoked",
                appKey: app.appKey,
                checkoutId: session.sessionId,
                serviceKey: session.source.serviceKey,
            }));
            throw new ForbiddenException("Transaction service authorization changed");
        }
    }

    private buildContext(
        app: CommerceAppRecord,
        buyer: Buyer,
        session: CommerceCheckout,
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
        isPrimaryResumingForeign: boolean,
    ): ResolvedContext {
        const checkoutId = session.sessionId;
        let allowedOps: Set<CheckoutOperation>;
        let allowedConnections: string[] | undefined;
        let delegatedConnections: string[] | undefined;
        let canHandoff: boolean;
        if (site) {
            allowedOps = new Set<CheckoutOperation>();
            const check = (op: CheckoutOperation, suffix: string) => {
                if (siteAllowsV2(site, app.appKey, "POST", `/v2/apps/${app.appKey}/checkouts/${checkoutId}/${suffix}`)) {
                    allowedOps.add(op);
                }
            };
            check("quote", "quote");
            check("confirm", "confirm");
            check("handoff", "handoff");
            check("pay", "pay");
            if (allowedOps.has("pay")) allowedOps.add("retry");
            check("refresh", "refresh");
            check("complete", "complete");
            check("cancel", "cancel");
            allowedConnections = grant.resourceKeys ? [...grant.resourceKeys] : siteConnections(site);
            delegatedConnections = intersectStrings(
                intersectStrings(session.source.site?.resourceKeys, grant.resourceKeys),
                grant.delegatedConnections,
            );
            canHandoff = Boolean(
                app.checkoutPath && app.applicationKey &&
                allowedOps.has("handoff") &&
                (grant.delegatedOperations?.length ?? 0) > 0 &&
                (delegatedConnections?.length ?? 0) > 0,
            );
        } else if (isPrimaryResumingForeign) {
            if (isLegacyHostedHandoff(session)) {
                const legacyOps = session.handoff?.delegatedOperations ?? defaultOpsForKind(session.source.kind);
                allowedOps = new Set(legacyOps);
                allowedConnections = intersectStrings(
                    intersectStrings(session.source.site?.resourceKeys, grant.resourceKeys),
                    session.handoff?.delegatedConnections,
                );
            } else {
                const persistedOps = session.handoff?.delegatedOperations ?? ALL_DELEGATED_OPS;
                const liveOps = grant.delegatedOperations ?? [];
                const liveSet = new Set(liveOps);
                allowedOps = new Set(persistedOps.filter(op => liveSet.has(op)));
                allowedConnections = intersectStrings(
                    intersectStrings(session.source.site?.resourceKeys, grant.resourceKeys),
                    intersectStrings(session.handoff?.delegatedConnections, grant.delegatedConnections),
                );
            }
            canHandoff = false;
        } else {
            allowedOps = new Set<CheckoutOperation>([
                "quote", "confirm", "pay", "retry", "refresh", "complete", "cancel",
                ...(app.checkoutPath && app.applicationKey ? ["handoff" as const] : []),
            ]);
            allowedConnections = undefined;
            canHandoff = Boolean(app.checkoutPath && app.applicationKey);
        }
        return {
            app,
            buyer,
            session,
            site,
            grant,
            currentOrigin: site?.origin ?? app.publicOrigin,
            allowedConnections,
            delegatedConnections,
            allowedOps,
            canHandoff,
            isPrimaryResumingForeign,
        };
    }

    private async buildSnapshot(context: ResolvedContext): Promise<CheckoutSnapshot> {
        const { app, buyer, session, grant } = context;
        const expired = Date.parse(session.expiresAt) <= Date.now();
        let order: OrderVerification | null = null;
        let latestPayment: CommercePayment | null = null;
        if (session.orderNo) {
            order = await this.orders.get(app.appKey, session.orderNo, buyer);
            latestPayment = await this.db.read(manager => manager.findOne(CommercePayment, {
                where: { appKey: app.appKey, orderNo: session.orderNo! },
                order: { attempt: "DESC" },
            })) ?? null;
        }

        const savedQuote = session.quoteId
            ? await this.db.read(manager => manager.findOne(CommerceQuote, {
                appKey: app.appKey, quoteId: session.quoteId!, realmKey: buyer.realmKey, userId: buyer.userId,
            }))
            : null;
        const activeQuote = order?.quote
            ? quoteView(order.quote)
            : savedQuote && Date.parse(savedQuote.snapshot.expiresAt) > Date.now()
                ? quoteView(savedQuote.snapshot)
                : null;

        let name = order?.product.name ?? savedQuote?.externalPurchase?.product.name;
        let channels: CheckoutChannelOption[] | undefined;
        let unavailableReason: CheckoutUnavailableReason | null = null;

        if (session.source.kind === "product" && !order) {
            // Cold-cache read-only projection: NEVER calls supplier catalog or previewPrice!
            const cached = await this.channels.listCheckoutChannelsCached(app.appKey, session.productCode, context.allowedConnections);
            if (cached) {
                name = cached.product.name;
                channels = await Promise.all(cached.channels.map(async ({ option, connection }) => {
                    const evalResult = await this.evaluateExecution(context, connection, session.productCode);
                    const { providerCode: _omit, ...buyerOption } = option;
                    return {
                        ...buyerOption,
                        available: evalResult.available,
                        ...(evalResult.executionModes.length ? { executionModes: evalResult.executionModes } : {}),
                        ...(evalResult.unavailableReason ? { unavailableReason: evalResult.unavailableReason } : {}),
                    };
                }));
                if (!channels.some(ch => ch.available)) {
                    unavailableReason = channels[0]?.unavailableReason ?? "no_execution_path";
                }
            } else {
                channels = [];
                unavailableReason = "no_execution_path";
            }
        } else if (savedQuote && !order) {
            const conn = await this.db.read(manager => manager.findOne(CommerceProviderConnection, {
                appKey: app.appKey, connectionId: savedQuote.snapshot.connection.connectionId,
            }));
            if (conn) {
                const evalResult = await this.evaluateExecution(context, conn, session.productCode);
                if (!evalResult.available) unavailableReason = evalResult.unavailableReason ?? "no_execution_path";
            } else {
                unavailableReason = "no_execution_path";
            }
        }

        const phase = this.projectPhase(session, activeQuote, order, latestPayment);
        const orderQuoteExpired = Boolean(
            order && order.status === "pending" && order.quote && Date.parse(order.quote.expiresAt) <= Date.now(),
        );
        const draftQuoteExpired = Boolean(
            !order && session.source.kind === "draft" && savedQuote && Date.parse(savedQuote.snapshot.expiresAt) <= Date.now(),
        );
        const fixedConnectionId = order?.quote?.connection.connectionId ??
            (activeQuote ? savedQuote?.snapshot.connection.connectionId : undefined);
        let orderPlan: Awaited<ReturnType<CommerceV2CheckoutService["evaluateExecution"]>> | null = null;
        let orderConn: CommerceProviderConnection | null = null;
        if (order?.quote?.connection.connectionId) {
            orderConn = await this.db.read(manager => manager.findOne(CommerceProviderConnection, {
                appKey: app.appKey, connectionId: order!.quote!.connection.connectionId,
            })) ?? null;
        }
        if (order && (phase === "payable" || phase === "failed") && !expired && !orderQuoteExpired) {
            if (orderConn) {
                orderPlan = await this.evaluateExecution(context, orderConn, order.product.productCode, order.orderNo);
                if (!orderPlan.available) {
                    unavailableReason = orderPlan.unavailableReason ?? "no_execution_path";
                }
            } else {
                unavailableReason = "no_execution_path";
            }
        }
        let draftHostedAvailable = false;
        if (!order && session.source.kind === "draft" && savedQuote && !draftQuoteExpired) {
            const draftConn = await this.db.read(manager => manager.findOne(CommerceProviderConnection, {
                appKey: app.appKey, connectionId: savedQuote.snapshot.connection.connectionId,
            }));
            if (draftConn) {
                const draftPlan = await this.evaluateExecution(context, draftConn, session.productCode);
                draftHostedAvailable = draftPlan.available && draftPlan.executionModes.includes("hosted");
            }
        }
        const ops = await this.projectAllowedOperations(
            context, phase, expired, orderQuoteExpired, activeQuote, order, latestPayment, unavailableReason,
            fixedConnectionId, orderPlan, channels, draftQuoteExpired, draftHostedAvailable, orderConn,
        );
        const orderSummary: CheckoutOrderSummary | null = order ? {
            orderNo: order.orderNo,
            status: order.status,
            amountMinor: order.amountMinor,
            currency: order.currency,
            verification: order.verification ?? (order.status === "paid" ? "confirmed" : "pending"),
            paidAt: order.paidAt,
            payment: order.payment ? {
                paymentId: order.payment.paymentId,
                mode: order.payment.mode,
                status: order.payment.status,
                amountMinor: order.payment.amountMinor,
                currency: order.payment.currency,
                ...(latestPayment?.checkoutEntry?.mode ? { executionMode: latestPayment.checkoutEntry.mode } : {}),
                retryable: order.status === "pending" && order.payment.status === "failed" && !expired && !orderQuoteExpired &&
                    order.verification !== "review" && orderPlan?.available !== false,
            } : null,
        } : null;

        return {
            checkoutId: session.sessionId,
            revision: session.revision ?? 1,
            expiresAt: session.expiresAt,
            expired,
            appKey: app.appKey,
            kind: session.source.kind,
            phase,
            productCode: session.productCode,
            ...(name ? { name } : {}),
            allowedOperations: ops,
            ...(channels !== undefined ? { channels } : {}),
            quote: activeQuote,
            order: orderSummary,
            returnUrl: grant.returnUrl ?? null,
            checkoutPath: effectiveCheckoutPath(session),
            ...(unavailableReason ? { unavailableReason } : {}),
        };
    }

    private projectPhase(
        _session: CommerceCheckout,
        activeQuote: CheckoutQuoteView | null,
        order: OrderVerification | null,
        latestPayment: CommercePayment | null,
    ): CheckoutPhase {
        if (order) {
            if (order.status === "paid") return "paid";
            if (order.verification === "review" || latestPayment?.verification === "review") return "review";
            if (!latestPayment) return "payable";
            if (latestPayment.status === "failed") return "failed";
            if (latestPayment.status === "succeeded") return "paid";
            if (latestPayment.externalRef) return "awaitingBuyer";
            if (latestPayment.providerCreationStartedAt) return "verifying";
            return "reserved";
        }
        return activeQuote ? "quoted" : "selecting";
    }

    private async projectAllowedOperations(
        context: ResolvedContext,
        phase: CheckoutPhase,
        expired: boolean,
        orderQuoteExpired: boolean,
        activeQuote: CheckoutQuoteView | null,
        order: OrderVerification | null,
        latestPayment: CommercePayment | null,
        unavailableReason: CheckoutUnavailableReason | null,
        fixedConnectionId?: string,
        orderPlan?: Awaited<ReturnType<CommerceV2CheckoutService["evaluateExecution"]>> | null,
        channels?: CheckoutChannelOption[],
        draftQuoteExpired = false,
        draftHostedAvailable = false,
        orderConn?: CommerceProviderConnection | null,
    ): Promise<CheckoutOperation[]> {
        const ops = new Set<CheckoutOperation>();
        const allow = (op: CheckoutOperation) => {
            if (context.allowedOps.has(op)) ops.add(op);
        };
        const canHandoffForSession = context.canHandoff && (
            !fixedConnectionId || !context.delegatedConnections || context.delegatedConnections.includes(fixedConnectionId)
        );
        const primaryHostedRegistrationValid = !hasHostedBinding(context.session) || (
            context.app.checkoutPath === effectiveCheckoutPath(context.session) &&
            context.app.publicOrigin === effectiveCheckoutPublicOrigin(context.session)
        );
        const primaryWriteAllowed = context.site ? true : primaryHostedRegistrationValid;

        if (order) {
            allow("refresh");
            if (phase === "paid" || phase === "review") {
                return [...ops];
            }
            if (!expired) {
                const boundOrigin = paymentExecutionOrigin(latestPayment?.checkoutEntry);
                const boundMode = latestPayment?.checkoutEntry?.mode;
                const hostedEntryUrl = context.app.checkoutPath ? hostedUrl(context.app, context.session.sessionId) : null;
                const isHostedAttempt = boundMode === "hosted" ||
                    (Boolean(hostedEntryUrl) && latestPayment?.checkoutEntry?.checkoutUrl === hostedEntryUrl);
                if (phase === "payable") {
                    if (!orderQuoteExpired && orderPlan?.available) {
                        if (primaryWriteAllowed) allow("pay");
                        if (primaryWriteAllowed && canHandoffForSession && orderPlan.executionModes.includes("hosted")) allow("handoff");
                    }
                } else if (phase === "reserved" || phase === "awaitingBuyer") {
                    if (isHostedAttempt) {
                        if (!context.site && context.currentOrigin === context.app.publicOrigin) {
                            if (!orderQuoteExpired && primaryHostedRegistrationValid &&
                                (!latestPayment?.checkoutEntry?.checkoutUrl || latestPayment.checkoutEntry.checkoutUrl === hostedEntryUrl)) {
                                allow("pay");
                            }
                        } else if (
                            canHandoffForSession && !orderQuoteExpired &&
                            hasHostedBinding(context.session) &&
                            context.app.checkoutPath === effectiveCheckoutPath(context.session) &&
                            context.app.publicOrigin === effectiveCheckoutPublicOrigin(context.session)
                        ) {
                            allow("pay");
                            allow("handoff");
                        }
                    } else if (!boundOrigin || boundOrigin === context.currentOrigin) {
                        if (!orderQuoteExpired && primaryWriteAllowed) allow("pay");
                    }
                    if (phase === "awaitingBuyer" && latestPayment && primaryWriteAllowed &&
                        (!boundOrigin || boundOrigin === context.currentOrigin)) {
                        if (latestPayment.mode === "mock" && !order.quote?.connection.capability) {
                            const canCompleteMock = Boolean(
                                context.app.salesEnabled &&
                                orderConn?.salesEnabled &&
                                canSellInEnvironment(orderConn.mode),
                            );
                            if (!orderQuoteExpired && canCompleteMock) allow("complete");
                            allow("cancel");
                        } else if (order.quote?.connection) {
                            const provider = await Promise.resolve()
                                .then(() => this.registry.forConnection(order.quote!.connection))
                                .catch(() => null);
                            if (typeof provider?.closeCheckout === "function") allow("cancel");
                        }
                    }
                } else if (phase === "failed") {
                    if (!orderQuoteExpired && orderPlan?.available) {
                        if (primaryWriteAllowed) allow("retry");
                        if (primaryWriteAllowed && canHandoffForSession && orderPlan.executionModes.includes("hosted")) allow("handoff");
                    }
                }
            }
            return [...ops];
        }

        allow("refresh");
        if (expired || !primaryWriteAllowed) return [...ops];
        if (context.session.source.kind === "product") allow("quote");
        const activeQuoteAvailable = !activeQuote || (channels
            ? channels.some(ch =>
                ch.bindingId === activeQuote.bindingId &&
                (ch.priceOptionId ?? undefined) === (activeQuote.priceOptionId ?? undefined) &&
                ch.available,
            )
            : !unavailableReason);
        if (activeQuote && activeQuoteAvailable && !draftQuoteExpired) allow("confirm");
        const canHandoffPreOrder = canHandoffForSession && !draftQuoteExpired && (
            context.session.source.kind === "draft"
                ? draftHostedAvailable
                : Boolean(
                    context.app.salesEnabled &&
                    (activeQuote
                        ? channels?.some(ch =>
                            ch.bindingId === activeQuote.bindingId &&
                            (ch.priceOptionId ?? undefined) === (activeQuote.priceOptionId ?? undefined) &&
                            ch.available &&
                            ch.executionModes?.includes("hosted"))
                        : channels?.some(ch => ch.available && ch.executionModes?.includes("hosted"))),
                )
        );
        if (canHandoffPreOrder) allow("handoff");
        return [...ops];
    }

    private async evaluateExecution(
        context: ResolvedContext,
        connection: CommerceProviderConnection,
        _productCode: string,
        orderNo?: string,
    ): Promise<{
        available: boolean;
        executionModes: CheckoutExecutionMode[];
        unavailableReason?: CheckoutUnavailableReason;
        samePageRecoveryUrl?: string;
    }> {
        const { app, currentOrigin, site, canHandoff, session } = context;
        if (!app.salesEnabled) return { available: false, executionModes: [], unavailableReason: "sales_paused" };
        if (!connection.salesEnabled || !canSellInEnvironment(connection.mode)) {
            return { available: false, executionModes: [], unavailableReason: "environment_disabled" };
        }
        if (context.allowedConnections && !context.allowedConnections.includes(connection.connectionId)) {
            return { available: false, executionModes: [], unavailableReason: "connection_outside_grant" };
        }
        let provider: PaymentProvider;
        try {
            provider = await this.channels.salesProvider(connection);
        } catch {
            return { available: false, executionModes: [], unavailableReason: "environment_disabled" };
        }
        const executionModes: CheckoutExecutionMode[] = [];
        let samePageRecoveryUrl: string | undefined;
        let originDenied = false;
        const probeOrderNo = orderNo ?? "00000000-0000-4000-8000-000000000000";
        const canUseHosted = Boolean(
            canHandoff &&
            app.checkoutPath &&
            (!context.delegatedConnections || context.delegatedConnections.includes(connection.connectionId)),
        );

        if (provider.preparePayment) {
            // Component provider requiring exact approved execution origin + legal HTTPS recovery URL (e.g. Paddle)
            const approvedHere = findApprovedExecutionOrigin(connection, currentOrigin);
            if (approvedHere) {
                const rec = resolveRecoveryUrl(app, connection, currentOrigin, session.sessionId, probeOrderNo, site, context.grant.shopMounted);
                if (rec) {
                    executionModes.push("same_page");
                    samePageRecoveryUrl = rec;
                }
            } else {
                originDenied = true;
            }
            if (canUseHosted && findApprovedExecutionOrigin(connection, app.publicOrigin)) {
                executionModes.push("hosted");
            }
        } else if (connection.capability) {
            const hasExplicitOrigins = Array.isArray(connection.executionOrigins) || Boolean(connection.checkoutOrigin);
            const approvedHere = hasExplicitOrigins
                ? Boolean(findApprovedExecutionOrigin(connection, currentOrigin))
                : !site;
            if (approvedHere) {
                executionModes.push("same_page");
                samePageRecoveryUrl = resolveRecoveryUrl(app, connection, currentOrigin, session.sessionId, probeOrderNo, site, context.grant.shopMounted) ?? currentOrigin;
            } else {
                originDenied = true;
            }
            const approvedPrimary = !hasExplicitOrigins || Boolean(findApprovedExecutionOrigin(connection, app.publicOrigin));
            if (canUseHosted && approvedPrimary) {
                executionModes.push("hosted");
            }
        } else if (connection.mode === "mock") {
            const mock = provider instanceof CommerceMockProvider ? provider : null;
            const isAuto = mock ? mock.checkoutExecutionMode === "automatic" : false;
            if (Array.isArray(connection.executionOrigins)) {
                if (findApprovedExecutionOrigin(connection, currentOrigin)) {
                    executionModes.push(isAuto ? "automatic" : "same_page");
                    samePageRecoveryUrl = resolveRecoveryUrl(app, connection, currentOrigin, session.sessionId, probeOrderNo, site, context.grant.shopMounted) ?? currentOrigin;
                } else {
                    originDenied = true;
                }
                if (canUseHosted && findApprovedExecutionOrigin(connection, app.publicOrigin)) {
                    executionModes.push("hosted");
                }
            } else {
                executionModes.push(isAuto ? "automatic" : "same_page");
                samePageRecoveryUrl = currentOrigin;
                if (canUseHosted) executionModes.push("hosted");
            }
        } else if (connection.checkoutOrigin?.startsWith("https://")) {
            if (Array.isArray(connection.executionOrigins)) {
                if (findApprovedExecutionOrigin(connection, currentOrigin)) {
                    executionModes.push("redirect");
                } else {
                    originDenied = true;
                }
                if (canUseHosted && findApprovedExecutionOrigin(connection, app.publicOrigin)) {
                    executionModes.push("hosted");
                }
            } else {
                executionModes.push("redirect");
                if (canUseHosted) executionModes.push("hosted");
            }
        }

        if (!executionModes.length) {
            return {
                available: false,
                executionModes,
                unavailableReason: originDenied ? "origin_not_approved" : "no_execution_path",
            };
        }
        return { available: true, executionModes, samePageRecoveryUrl };
    }

    private async coalescedReconcile(checkoutId: string, appKey: string, orderNo: string): Promise<void> {
        const existing = this.refreshInFlight.get(checkoutId);
        if (existing) return existing;
        const cooldownMs = process.env.NODE_ENV === "test" ? 0 : 1_000;
        const last = this.lastRefreshAt.get(checkoutId) ?? 0;
        if (cooldownMs > 0 && Date.now() - last < cooldownMs) return;
        if (this.lastRefreshAt.size >= 512) {
            this.lastRefreshAt.delete(this.lastRefreshAt.keys().next().value!);
        }
        this.lastRefreshAt.set(checkoutId, Date.now());
        const work = this.payments.reconcile(appKey, orderNo).then(() => undefined).finally(() => {
            this.refreshInFlight.delete(checkoutId);
        });
        this.refreshInFlight.set(checkoutId, work);
        return work;
    }

    private buildSource(
        app: CommerceAppRecord,
        kind: CheckoutSource["kind"],
        site: SiteRequestContext | undefined,
        grant: CheckoutAuthorization,
        serviceKey?: string,
    ): CheckoutSource {
        return {
            kind,
            publicOrigin: app.publicOrigin,
            applicationKey: app.applicationKey,
            checkoutPath: null,
            shopPath: app.shopPath ?? undefined,
            origin: site?.origin ?? app.publicOrigin,
            ...(site ? {
                site: {
                    origin: site.origin,
                    prefix: site.prefix,
                    clientId: site.clientId,
                    version: site.version,
                    ...(grant.resourceKeys ? { resourceKeys: [...grant.resourceKeys] } : {}),
                },
            } : {}),
            ...(serviceKey ? { serviceKey } : {}),
        };
    }

    private validateStartInput(input: CreateV2CheckoutDto) {
        if (input.kind === "product") {
            if (!input.productCode || !input.requestId || input.quoteId || input.orderNo) {
                throw new BadRequestException("Product checkout requires productCode and requestId only");
            }
        } else if (input.kind === "draft") {
            if (!input.quoteId || input.productCode || input.requestId || input.orderNo) {
                throw new BadRequestException("Draft checkout requires quoteId only");
            }
        } else if (input.kind === "order") {
            if (!input.orderNo || input.productCode || input.requestId || input.quoteId) {
                throw new BadRequestException("Order checkout requires orderNo only");
            }
        }
    }

    private assertProductReplayMatches(existing: CommerceCheckout, productCode: string, site?: SiteRequestContext) {
        if (existing.source.kind !== "product" || existing.productCode !== productCode) {
            throw new ConflictException("Checkout request already used");
        }
        if (existing.source.site || site) {
            if (!siteIdentityMatches(existing.source.site, site) ||
                (site && existing.source.site?.version !== undefined && existing.source.site.version !== site.version)) {
                throw new ForbiddenException("Checkout belongs to another site");
            }
        }
    }

    private assertCallerOwnsExisting(existing: CommerceCheckout, site?: SiteRequestContext) {
        if (site) {
            if (!existing.source.site || !siteIdentityMatches(existing.source.site, site) ||
                (existing.source.site.version !== undefined && existing.source.site.version !== site.version)) {
                throw new ForbiddenException("Checkout belongs to another site");
            }
            return;
        }
        if (existing.source.site && !hasHostedBinding(existing)) {
            throw new ForbiddenException("Checkout has not been handed off to the primary origin");
        }
    }

    private assertUnexpired(session: CommerceCheckout) {
        if (Date.parse(session.expiresAt) <= Date.now()) {
            throw new CommerceBuyerError("checkout_expired", "Checkout expired", HttpStatus.CONFLICT);
        }
    }

    private assertRevision(session: CommerceCheckout, expectedRevision: number) {
        if ((session.revision ?? 1) !== expectedRevision) {
            throw new CommerceBuyerError("revision_conflict", "Checkout revision mismatch", HttpStatus.CONFLICT);
        }
    }
}
