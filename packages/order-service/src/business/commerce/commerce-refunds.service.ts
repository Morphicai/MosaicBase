import { ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { EntityManager, In } from "typeorm";
import { isMoney } from "@mosaic-base/commerce-contract";
import type { RefundEvidence, RefundRequest, RefundStatus, RefundView } from "@mosaic-base/commerce-contract";
import { OrderEventService } from "../order/services/order-event.service";
import { PaymentProviderRegistry } from "../order/services/payment-provider-registry.service";
import { requireConnection } from "./commerce-channels.service";
import { CommerceDatabase } from "./commerce.database";
import { allocateDeliveryPosition } from "./commerce-delivery.service";
import type { CreateRefundDto } from "./commerce.dto";
import { CommerceBillingPeriod, CommerceOrder, CommercePayment, CommerceProviderConnection, CommerceQuote, CommerceRefund } from "./commerce.entity";

type OriginalPayment = {
    order: CommerceOrder;
    payment: CommercePayment;
    connection: CommerceProviderConnection;
};

export const pendingRefundStatuses: RefundStatus[] = ["pending_approval", "unknown", "requested"];
const reservedStatuses: RefundStatus[] = ["approved", ...pendingRefundStatuses];

export function refundView(refund: CommerceRefund): RefundView {
    const { refundId, orderNo, status, externalRefundId, amountMinor, currency } = refund;
    return { refundId, orderNo, status, externalRefundId, amountMinor, currency };
}

@Injectable()
export class CommerceRefundsService {
    constructor(private readonly db: CommerceDatabase, private readonly registry: PaymentProviderRegistry,
        private readonly events: OrderEventService) {}

    async request(appKey: string, orderNo: string, requestedBy: string, input: CreateRefundDto, serviceKey?: string): Promise<RefundView> {
        const reserve = await this.db.transaction(async manager => {
            const original = await this.originalPayment(manager, appKey, orderNo);
            if (serviceKey && original.order.product.fulfillmentServiceKey !== serviceKey && original.order.businessServiceKey !== serviceKey) {
                throw new NotFoundException("Order not found");
            }
            const { payment, connection } = original;
            const provider = (await this.registry.forConnection(connection)).refunds;
            if (!provider) throw new ConflictException("Refunds are unavailable on the original payment connection");
            const { amountMinor } = input;
            const requestId = input.requestId.toLowerCase();
            const reason = input.reason.trim();
            const money = { amountMinor, currency: payment.currency };
            if (!isMoney(money) || !reason) throw new ConflictException("Invalid refund amount or reason");

            const existing = await manager.findOne(CommerceRefund, { orderNo, requestId });
            if (existing) {
                if (existing.requestId !== requestId || existing.amountMinor !== amountMinor || existing.reason !== reason) {
                    throw new ConflictException("Refund request was already used with different parameters");
                }
                return { refund: existing, request: null, provider };
            }

            await this.requireRemaining(manager, original, amountMinor, reservedStatuses);
            const refund: CommerceRefund = { ...money, orderNo, refundId: randomUUID(), requestId, requestedBy, reason,
                connectionId: connection.connectionId, paymentMode: payment.mode, externalRefundId: null, status: "requested" };
            await manager.insert(CommerceRefund, refund);
            await this.events.record({ orderNo, refundId: refund.refundId, actorId: requestedBy,
                eventType: "refund_requested", success: true }, manager);
            return { refund, request: this.refundRequest(original, refund), provider };
        });
        if (!reserve.request) return refundView(reserve.refund);
        return this.submit(appKey, reserve.refund, reserve.provider, reserve.request);
    }

    async recover(appKey: string, orderNo: string, refundId: string, serviceKey?: string) {
        return (await this.checkApplication(appKey, orderNo, refundId, true, serviceKey)).refund;
    }

    async checkApplication(appKey: string, orderNo: string, refundId: string, resumeSubmission = false, serviceKey?: string) {
        const work = await this.db.transaction(async manager => {
            const original = await this.originalPayment(manager, appKey, orderNo);
            if (serviceKey && original.order.product.fulfillmentServiceKey !== serviceKey && original.order.businessServiceKey !== serviceKey) {
                throw new NotFoundException("Order not found");
            }
            const refund = await manager.findOne(CommerceRefund, { refundId, orderNo, connectionId: original.connection.connectionId });
            if (!refund || (!refund.requestId && (resumeSubmission || !refund.externalRefundId))) {
                throw new NotFoundException("Refund application not found");
            }
            const provider = (await this.registry.forConnection(original.connection)).refunds;
            return { refund, provider, original };
        });
        const { refund, provider, original } = work;
        if (!pendingRefundStatuses.includes(refund.status)) return { refund: refundView(refund), matched: true };
        if (!provider) throw new ConflictException("Refund lookup is unavailable");
        if (!refund.requestId) {
            if (!provider.list) throw new ServiceUnavailableException("Provider refund listing is unavailable");
            const evidence = (await provider.list(original.connection, original.payment.externalRef!))
                .find(item => item.externalRefundId === refund.externalRefundId);
            return evidence
                ? { refund: await this.recordVerified(appKey, refund.connectionId, orderNo, evidence, refundId), matched: true }
                : { refund: refundView(refund), matched: false };
        }
        const request = this.refundRequest(original, refund);
        const evidence = await provider.query(request);
        if (evidence) return { refund: await this.recordVerified(appKey, refund.connectionId, orderNo, evidence, refundId), matched: true };
        if (!resumeSubmission || !provider.idempotentRequest || refund.externalRefundId || refund.status === "pending_approval") {
            return { refund: refundView(refund), matched: false };
        }
        const resumed = await this.submit(appKey, refund, provider, request);
        return { refund: resumed, matched: resumed.status !== "unknown" };
    }

    private async submit(appKey: string, refund: CommerceRefund, provider: { request(request: RefundRequest): Promise<RefundEvidence> },
        request: RefundRequest) {
        const { connectionId, orderNo, refundId } = refund;
        try {
            const evidence = await provider.request(request);
            return await this.recordVerified(appKey, connectionId, orderNo, evidence, refundId);
        } catch {
            return this.db.transaction(async manager => {
                await manager.update(CommerceRefund, { refundId, status: "requested" }, { status: "unknown" });
                return refundView(await manager.findOneOrFail(CommerceRefund, { refundId }));
            });
        }
    }

    async sync(appKey: string, orderNo: string, scope?: { connectionId: string; paymentId?: string; refundId?: string; externalRef?: string }) {
        const work = await this.db.transaction(async manager => {
            const original = await this.originalPayment(manager, appKey, orderNo);
            if (scope && (scope.connectionId !== original.connection.connectionId ||
                scope.paymentId && original.payment.paymentId !== scope.paymentId)) throw new ConflictException("Refund event ownership mismatch");
            const provider = (await this.registry.forConnection(original.connection)).refunds;
            if (!provider) throw new ConflictException("Refund lookup is unavailable");
            const statuses: RefundStatus[] = ["requested", "unknown", "pending_approval"];
            const refunds = await manager.find(CommerceRefund, { orderNo,
                ...(scope?.refundId ? { refundId: scope.refundId } : { status: In(statuses) }) });
            if (scope?.refundId && !refunds.length) throw new NotFoundException("Refund application not linked");
            return { original, refunds, provider };
        });
        for (const refund of work.refunds) {
            if (!refund.requestId) continue;
            const result = await work.provider.query(this.refundRequest(work.original, refund));
            if (scope?.refundId && scope.externalRef && result?.externalRefundId !== scope.externalRef) {
                throw new ServiceUnavailableException("Provider refund is not yet verified");
            }
            if (result) await this.recordVerified(appKey, refund.connectionId, orderNo, result, refund.refundId);
        }
        if (!scope?.refundId && work.provider.list) {
            const listed = await work.provider.list(work.original.connection, work.original.payment.externalRef!);
            if (scope?.externalRef && !listed.some(item => item.externalRefundId === scope.externalRef)) {
                throw new ServiceUnavailableException("Provider refund is not yet verified");
            }
            for (const item of listed) {
                await this.recordVerified(appKey, work.original.connection.connectionId, orderNo, item);
            }
        }
    }

    private refundRequest(original: OriginalPayment, refund: CommerceRefund): RefundRequest {
        return { connection: original.connection, externalTransactionId: original.payment.externalRef!,
            refundId: refund.refundId, amountMinor: refund.amountMinor, currency: refund.currency, reason: refund.reason! };
    }

    // Only called with results read from the original provider connection.
    recordVerified(appKey: string, connectionId: string, orderNo: string, evidence: RefundEvidence, refundId?: string): Promise<RefundView> {
        if (!isMoney(evidence) || !/^[a-zA-Z0-9_:-]{1,192}$/.test(evidence.externalRefundId) ||
            !["pending_approval", "approved", "rejected"].includes(evidence.status)) {
            throw new ConflictException("Invalid provider refund evidence");
        }
        return this.db.transaction(async manager => {
            const original = await this.originalPayment(manager, appKey, orderNo);
            const { payment } = original;
            if (original.connection.connectionId !== connectionId || evidence.externalTransactionId !== payment.externalRef ||
                evidence.currency !== payment.currency || evidence.amountMinor > payment.amountMinor) {
                throw new ConflictException("Refund does not match the original payment");
            }

            const linked = await manager.findOne(CommerceRefund, { connectionId, externalRefundId: evidence.externalRefundId });
            const application = refundId ? await manager.findOne(CommerceRefund, { refundId, connectionId, orderNo }) : undefined;
            if ((refundId && !application) || (linked && application && linked.refundId !== application.refundId) ||
                (application?.externalRefundId && application.externalRefundId !== evidence.externalRefundId)) {
                throw new ConflictException("Refund does not match its original application");
            }
            const hinted = !refundId && !linked && evidence.refundId
                ? await manager.findOne(CommerceRefund, { refundId: evidence.refundId, connectionId, orderNo })
                : undefined;
            const matchedHint = hinted && !hinted.externalRefundId &&
                hinted.amountMinor === evidence.amountMinor && hinted.currency === evidence.currency
                ? hinted
                : undefined;
            const existing = linked ?? application ?? matchedHint;
            if (existing && (existing.orderNo !== orderNo || existing.currency !== evidence.currency ||
                existing.amountMinor !== evidence.amountMinor)) {
                throw new ConflictException("Refund evidence conflicts with the original refund");
            }
            if (existing?.status === evidence.status) return refundView(existing);
            if (existing?.status === "approved" || existing?.status === "rejected") {
                if (evidence.status === "pending_approval") return refundView(existing);
                throw new ConflictException("Refund approval conflicts with its stored state");
            }

            if (evidence.status === "approved") await this.requireRemaining(manager, original, evidence.amountMinor, ["approved"]);
            return this.save(manager, original, evidence, existing);
        });
    }

    private async originalPayment(manager: EntityManager, appKey: string, orderNo: string): Promise<OriginalPayment> {
        const order = await manager.findOne(CommerceOrder, { appKey, orderNo, status: "paid" },
            manager.connection.options.type === "better-sqlite3" ? undefined : { lock: { mode: "pessimistic_write" } });
        if (!order) throw new ConflictException("Refund requires a confirmed order");
        const payment = await manager.findOne(CommercePayment, { appKey, orderNo, status: "succeeded" });
        const quote = order.quoteId ? await manager.findOne(CommerceQuote, { appKey, quoteId: order.quoteId }) : undefined;
        const period = order.quoteId ? undefined : await manager.findOne(CommerceBillingPeriod, { orderNo });
        const connectionId = quote?.snapshot.connection.connectionId ?? period?.connectionId;
        if (!payment?.externalRef || !connectionId) throw new ConflictException("Refund requires the original payment");
        const connection = await requireConnection(manager, appKey, connectionId);
        if (payment.mode !== connection.mode || payment.providerCode !== connection.providerCode) {
            throw new ConflictException("Refund does not match the original payment");
        }
        return { order, payment, connection };
    }

    private async requireRemaining(manager: EntityManager, { order, payment }: OriginalPayment, amountMinor: number,
        statuses: RefundStatus[]): Promise<void> {
        const refunds = await manager.find(CommerceRefund, { orderNo: order.orderNo, status: In(statuses) });
        const remaining = refunds.reduce((balance, row) => balance - row.amountMinor, payment.amountMinor);
        if (amountMinor > remaining) throw new ConflictException("Refund exceeds the remaining captured payment");
    }

    private async save(manager: EntityManager, { order, payment, connection }: OriginalPayment, evidence: RefundEvidence,
        existing?: CommerceRefund): Promise<RefundView> {
        const { externalRefundId, status, amountMinor, currency } = evidence;
        const refund: CommerceRefund = { ...existing, refundId: existing?.refundId ?? randomUUID(), orderNo: order.orderNo,
            connectionId: connection.connectionId, externalRefundId, status, amountMinor, currency, paymentMode: payment.mode };
        const serviceKey = order.product.fulfillmentServiceKey;
        if (status === "approved" && serviceKey) {
            Object.assign(refund, await allocateDeliveryPosition(manager, "refund-changes", order.appKey, serviceKey, payment.mode));
        }
        if (existing) await manager.update(CommerceRefund, existing.refundId, refund);
        else await manager.insert(CommerceRefund, refund);
        return refundView(refund);
    }
}
