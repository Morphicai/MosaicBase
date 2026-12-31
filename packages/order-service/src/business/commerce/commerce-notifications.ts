import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Injectable, Logger,
    NotFoundException, OnModuleDestroy, OnModuleInit, Optional, Param, Post, RawBodyRequest, Req, UnauthorizedException } from "@nestjs/common";
import type { ProviderEvent, ProviderNotification } from "@mosaic-base/commerce-contract";
import type { Request } from "express";
import { IsNull, LessThanOrEqual } from "typeorm";
import { AllowAnonymous, RequireGrant, ServiceAuth } from "../../shared/decorators/auth.decorators";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { OrderEventService } from "../order/services/order-event.service";
import { requireConnection } from "./commerce-channels.service";
import { CommerceDatabase, isUniqueViolation } from "./commerce.database";
import { CommerceOrder, CommercePayment, CommerceProviderNotification, CommerceRefund, CommerceSubscription } from "./commerce.entity";
import type { CommerceRequest } from "./commerce.access";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceRefundsService } from "./commerce-refunds.service";
import { CommerceSubscriptionService } from "./commerce-subscription.service";
import { PaddlePaymentProvider } from "./paddle-payment.provider";

const eventId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const ref = /^[A-Za-z0-9._:-]{1,192}$/;

@Injectable()
export class CommerceNotifications implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(CommerceNotifications.name);
    private timer?: NodeJS.Timeout;
    private batch?: Promise<void>;

    constructor(private readonly db: CommerceDatabase, private readonly registry: PaymentProviderRegistry,
        private readonly payments: CommercePaymentService, private readonly refunds: CommerceRefundsService,
        @Optional() private readonly subscriptions?: CommerceSubscriptionService,
        @Optional() private readonly events?: OrderEventService) {}

    async receiveMock(appKey: string, connectionId: string, rawBody?: Buffer, signature?: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        if (connection.mode !== "mock" || connection.providerCode !== "mock") throw new NotFoundException("Mock notification target not found");
        const provider = this.registry.getProvider(connection.providerCode);
        const notification = rawBody && rawBody.length <= 16_384 && typeof signature === "string" &&
            provider.verifyNotification?.(connection, rawBody, signature);
        if (!notification) throw new UnauthorizedException("Mock notification could not be verified");
        const { eventId: id, kind, orderNo, paymentId } = notification;
        await this.record(appKey, connectionId, { eventId: id, kind, orderNo, paymentId });
    }

    async receivePaddle(appKey: string, connectionId: string, body?: Buffer, signature?: string) {
        const connection = await this.db.read(manager => requireConnection(manager, appKey, connectionId));
        if ((connection.mode !== "sandbox" && connection.mode !== "live") ||
            connection.providerCode !== "paddle" || connection.capability || !connection.accountId) {
            throw new NotFoundException("Paddle notification target not found");
        }
        const provider = this.registry.getProvider("paddle");
        const event = provider instanceof PaddlePaymentProvider && body && body.length <= 262_144 && signature &&
            provider.readNotification(connection, body, signature);
        if (!event || !event.event_id || !/^evt_[a-z0-9]{26}$/.test(event.event_id)) {
            throw new UnauthorizedException("Paddle notification could not be verified");
        }
        const source = { appKey, connectionId, accountId: connection.accountId, providerCode: "paddle", mode: connection.mode };
        const subscriptionEvent = ["subscription.created", "subscription.updated", "subscription.past_due", "subscription.canceled"].includes(event.event_type ?? "");
        const renewalEvent = event.data?.origin === "subscription_recurring";
        if (subscriptionEvent || renewalEvent) {
            if (connection.mode !== "sandbox") return;
            const externalRef = subscriptionEvent ? event.data?.id : event.data?.subscription_id;
            const transactionId = renewalEvent ? event.data?.id : undefined;
            const completed = event.event_type === "transaction.completed";
            const binding = event.data?.custom_data?.mosaic;
            if (!externalRef || !/^sub_[a-z0-9]{26}$/.test(externalRef) ||
                binding && (binding.appId !== appKey || binding.connectionId && binding.connectionId !== connectionId)) return;
            if (renewalEvent && (!transactionId || !/^txn_[a-z0-9]{26}$/.test(transactionId) ||
                !["transaction.completed", "transaction.payment_failed", "transaction.past_due"].includes(event.event_type ?? ""))) return;
            await this.record(appKey, connectionId, { eventId: event.event_id, connection: source,
                kind: "subscription", externalRef, ...(transactionId && { renewal: { transactionId, completed } }) });
            return;
        }
        const transactionEvents = ["transaction.created", "transaction.paid", "transaction.completed", "transaction.canceled"];
        if (event.event_type && transactionEvents.includes(event.event_type)) {
            const binding = event.data?.custom_data?.mosaic;
            const externalRef = event.data?.id;
            if (binding?.appId !== appKey ||
                ((connection.mode === "live" || binding.connectionId) && binding.connectionId !== connectionId) ||
                !binding.attemptId || !eventId.test(binding.attemptId) ||
                !externalRef || !/^txn_[a-z0-9]{26}$/.test(externalRef)) return;
            await this.record(appKey, connectionId, { eventId: event.event_id, connection: source,
                kind: "payment", paymentId: binding.attemptId, externalRef });
        }
        if (event.event_type === "adjustment.updated" && event.data?.action === "refund") {
            const externalRef = event.data.id;
            if (!externalRef || !/^adj_[a-z0-9]{26}$/.test(externalRef)) return;
            const refundId = typeof event.data.reason === "string"
                ? /^\[Mosaic refund ([a-f0-9-]+)\] /.exec(event.data.reason)?.[1]
                : undefined;
            if (refundId && eventId.test(refundId)) {
                await this.record(appKey, connectionId, { eventId: event.event_id, connection: source,
                    kind: "refund", refundId, externalRef });
                return;
            }
            const externalTxnId = event.data.transaction_id;
            if (!externalTxnId || !/^txn_[a-z0-9]{26}$/.test(externalTxnId)) return;
            const payment = await this.db.read(manager => manager.createQueryBuilder(CommercePayment, "payment")
                .innerJoin(CommerceOrder, "original", "original.orderNo = payment.orderNo AND original.appKey = payment.appKey")
                .where("payment.appKey = :appKey AND payment.providerCode = :providerCode AND payment.mode = :mode", source)
                .andWhere("original.connectionId = :connectionId", { connectionId })
                .andWhere("payment.externalRef = :externalTxnId AND payment.status = 'succeeded'", { externalTxnId })
                .getOne());
            if (!payment) return;
            await this.record(appKey, connectionId, {
                eventId: event.event_id, orderNo: payment.orderNo, kind: "refund", paymentId: payment.paymentId, externalRef,
            });
        }
    }

    async receiveProvider(sender: string, notification: ProviderEvent) {
        const source = notification?.connection;
        if (!source || ![source.appKey, source.connectionId, source.accountId, source.providerCode, source.mode]
            .every(value => typeof value === "string" && ref.test(value)) || !eventId.test(notification.eventId) ||
            typeof notification.externalRef !== "string" || !ref.test(notification.externalRef) ||
            !["payment", "refund", "subscription"].includes(notification.kind) ||
            notification.kind === "payment" && !eventId.test(notification.paymentId) ||
            notification.kind === "refund" && !eventId.test(notification.refundId)) {
            throw new BadRequestException("Invalid Commerce provider event");
        }
        const connection = await this.db.read(manager => requireConnection(manager, source.appKey, source.connectionId));
        if (!connection.capability || sender !== connection.capability.serviceKey || source.providerCode !== connection.providerCode ||
            source.accountId !== connection.accountId || source.mode !== connection.mode) {
            throw new ForbiddenException("Provider event does not belong to this connection");
        }
        const { eventId: id, kind, externalRef } = notification;
        const event = { eventId: id, externalRef, connection: { appKey: source.appKey, connectionId: source.connectionId,
            accountId: source.accountId, providerCode: source.providerCode, mode: source.mode } };
        await this.record(source.appKey, source.connectionId, kind === "payment" ? { ...event, kind, paymentId: notification.paymentId } :
            kind === "refund" ? { ...event, kind, refundId: notification.refundId } : { ...event, kind });
    }

    private async record(appKey: string, connectionId: string, notification: ProviderNotification | ProviderEvent) {
        try {
            await this.db.transaction(manager => manager.insert(CommerceProviderNotification, {
                connectionId, appKey, eventId: notification.eventId,
                notification,
                attempts: 0, receivedAt: new Date().toISOString(), outcome: "received", nextAttemptAt: new Date().toISOString(), processedAt: null,
            }));
        } catch (error) {
            if (!isUniqueViolation(error)) throw error;
            const existing = await this.db.read(manager => manager.findOne(CommerceProviderNotification, { connectionId, eventId: notification.eventId }));
            if (JSON.stringify(existing?.notification) !== JSON.stringify(notification)) throw new ConflictException("Provider event ID was reused");
        }
    }

    private async processProvider(event: ProviderEvent) {
        const { appKey, connectionId } = event.connection;
        if (event.kind === "payment") {
            const payment = await this.db.read(manager => manager.findOne(CommercePayment, { appKey, paymentId: event.paymentId }));
            if (!payment) throw new NotFoundException("Provider payment not linked");
            const outcome = await this.payments.reconcile(appKey, payment.orderNo,
                { connectionId, paymentId: event.paymentId, externalRef: event.externalRef });
            return { orderNo: payment.orderNo, outcome };
        } else if (event.kind === "refund") {
            const refund = await this.db.read(manager => manager.findOne(CommerceRefund, { refundId: event.refundId }));
            if (!refund) throw new NotFoundException("Provider refund not linked");
            if (refund.connectionId !== connectionId) return { outcome: "rejected" };
            if (refund.externalRefundId && refund.externalRefundId !== event.externalRef) {
                return { orderNo: refund.orderNo, outcome: "rejected" };
            }
            await this.refunds.sync(appKey, refund.orderNo, { connectionId, refundId: event.refundId, externalRef: event.externalRef });
            return { orderNo: refund.orderNo, outcome: "verified" };
        } else {
            const subscription = await this.db.read(manager => manager.findOne(CommerceSubscription,
                { appKey, connectionId, externalSubscriptionId: event.externalRef }));
            if (!subscription || !this.subscriptions) throw new NotFoundException("Provider subscription not linked");
            await this.subscriptions.sync(appKey, subscription.subscriptionId, event.renewal);
            return { orderNo: subscription.initialOrderNo, outcome: "verified" };
        }
    }

    onModuleInit() {
        this.timer = setInterval(() => {
            if (this.batch) return;
            this.batch = this.processBatch().catch(() => this.logger.warn("Provider event processing will retry"))
                .finally(() => { this.batch = undefined; });
        }, 1000);
        this.timer.unref();
    }

    async onModuleDestroy() {
        if (this.timer) clearInterval(this.timer);
        await this.batch;
    }

    async diagnostics(appKey: string, connectionId: string) {
        return this.db.read(async manager => {
            await requireConnection(manager, appKey, connectionId);
            const rows = await manager.find(CommerceProviderNotification, {
                where: { appKey, connectionId }, order: { receivedAt: "DESC", eventId: "DESC" }, take: 50,
            });
            return rows.map(({ eventId, notification, receivedAt, processedAt, attempts, nextAttemptAt, outcome, diagnosticReason }) =>
                ({ eventId, kind: notification.kind, receivedAt, processedAt, attempts, nextAttemptAt,
                    outcome: outcome ?? (processedAt ? "historical" : "received"), reason: diagnosticReason,
                    externalRef: "externalRef" in notification ? notification.externalRef : undefined }));
        });
    }

    async retry(appKey: string, connectionId: string, eventId: string) {
        const row = await this.db.read(async manager => {
            await requireConnection(manager, appKey, connectionId);
            return manager.findOne(CommerceProviderNotification, { appKey, connectionId, eventId });
        });
        if (!row) throw new NotFoundException("Provider event not found");
        if (!row.processedAt && (row.outcome !== "processing" || row.nextAttemptAt <= new Date().toISOString())) {
            await this.process(row);
        }
    }

    async processBatch() {
        const ready = await this.db.read(manager => manager.find(CommerceProviderNotification, {
            where: { processedAt: IsNull(), nextAttemptAt: LessThanOrEqual(new Date().toISOString()) },
            order: { nextAttemptAt: "ASC" }, take: 20,
        }));
        for (const row of ready) await this.process(row);
    }

    private async process({ appKey, connectionId, eventId, notification, attempts, nextAttemptAt }: CommerceProviderNotification) {
        const key = { appKey, connectionId, eventId };
        const lease = new Date(Date.now() + 60_000).toISOString();
        const claim = await this.db.transaction(manager => manager.update(CommerceProviderNotification,
            { ...key, processedAt: IsNull(), nextAttemptAt, attempts },
            { attempts: attempts + 1, nextAttemptAt: lease, outcome: "processing" }));
        if (!claim.affected) return;
        let outcome: string;
        let orderNo: string | undefined;
        let reason: string | null = null;
        try {
            if ("connection" in notification) ({ outcome, orderNo } = await this.processProvider(notification));
            else {
                const scope = {
                    connectionId,
                    paymentId: notification.paymentId,
                    ...(notification.externalRef ? { externalRef: notification.externalRef } : {}),
                };
                orderNo = notification.orderNo;
                if (notification.kind === "payment") outcome = await this.payments.reconcile(appKey, orderNo, scope);
                else {
                    await this.refunds.sync(appKey, orderNo, scope);
                    outcome = "verified";
                }
            }
            if (outcome === "rejected") reason = "ownership_mismatch";
            if (outcome === "unlinked") reason = "record_not_linked";
            if (outcome === "pending") reason = "subscription_evidence_pending";
        } catch (error) {
            if (error instanceof NotFoundException) {
                outcome = "unlinked";
                reason = "record_not_linked";
            } else if (error instanceof ConflictException) {
                outcome = "rejected";
                reason = "evidence_conflict";
            } else {
                outcome = "lookup_failed";
                reason = "lookup_unavailable";
            }
        }
        const finished = outcome === "verified" || outcome === "rejected";
        const retryAt = new Date(Date.now() + Math.min(300, 2 ** Math.min(attempts, 9)) * 1000).toISOString();
        await this.db.transaction(async manager => {
            const updated = await manager.update(CommerceProviderNotification, { ...key, nextAttemptAt: lease, attempts: attempts + 1 },
                { outcome, diagnosticReason: reason, processedAt: finished ? new Date().toISOString() : null, nextAttemptAt: retryAt });
            if (updated.affected && orderNo && finished) {
                await this.events?.record({ orderNo, eventType: outcome === "verified" ? "provider_event_verified" : "provider_event_rejected",
                    reason: eventId, success: outcome === "verified" }, manager);
            }
        });
    }

}

@Controller("v1/provider-events")
export class CommerceProviderEventsController {
    constructor(private readonly notifications: CommerceNotifications) {}

    @Get("readiness")
    @ServiceAuth()
    @RequireGrant("commerce:provider-events")
    async readiness() {
        return { ready: true };
    }

    @Post()
    @HttpCode(202)
    @ServiceAuth()
    @RequireGrant("commerce:provider-events")
    async receive(@Body() event: ProviderEvent, @Req() request: CommerceRequest) {
        await this.notifications.receiveProvider(request.serviceIdentity!.key, event);
        return { accepted: true };
    }
}

@Controller("public/v1/webhooks")
export class CommerceNotificationsController {
    constructor(private readonly notifications: CommerceNotifications) {}

    @Post("mock/:appKey/:connectionId")
    @HttpCode(200)
    @AllowAnonymous("external")
    async mock(@Param("appKey") appKey: string, @Param("connectionId") connectionId: string,
        @Headers("x-mosaic-mock-signature") signature: string | undefined, @Req() request: RawBodyRequest<Request>) {
        await this.notifications.receiveMock(appKey, connectionId, request.rawBody, signature);
        return { accepted: true };
    }

    @Post("paddle/:appKey/:connectionId")
    @HttpCode(200)
    @AllowAnonymous("external")
    async paddle(@Param("appKey") appKey: string, @Param("connectionId") connectionId: string,
        @Headers("paddle-signature") signature: string | undefined, @Req() request: RawBodyRequest<Request>) {
        await this.notifications.receivePaddle(appKey, connectionId, request.rawBody, signature);
        return { accepted: true };
    }
}
