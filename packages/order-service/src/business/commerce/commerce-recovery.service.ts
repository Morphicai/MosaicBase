import { Injectable, NotFoundException } from "@nestjs/common";
import { CommerceDatabase } from "./commerce.database";
import { CommerceEvent, CommerceOrder, CommercePayment, CommerceRefund } from "./commerce.entity";
import { CommercePaymentService } from "./commerce-payment.service";
import { CommerceRefundsService, pendingRefundStatuses } from "./commerce-refunds.service";
import type { AdminRecoveryQueryDto } from "./commerce.dto";
import { recoveryFinding, type RecoveryFinding } from "./commerce-recovery-finding";
import { OrderEventService } from "../order/services/order-event.service";

const pageSize = 25;

@Injectable()
export class CommerceRecoveryService {
    constructor(private readonly db: CommerceDatabase, private readonly payments: CommercePaymentService,
        private readonly refunds: CommerceRefundsService, private readonly events: OrderEventService) {}

    list(appKey: string, input: AdminRecoveryQueryDto) {
        const { mode, connectionId, minAgeMinutes, page = 1 } = input;
        const refund = input.kind === "refund";
        const id = refund ? "item.refund_id" : "item.payment_id";
        const attemptMode = refund ? "item.payment_mode" : "item.mode";
        const correlation = refund ? "refund_id" : "payment_id";
        const eventType = refund ? "refund" : "payment";
        const firstEvent = `(SELECT MIN(started.created_at) FROM op_biz_order_event started
            WHERE started.order_no = ord.order_no AND started.${correlation} = ${id}
                AND started.type = :startedType)`;
        const started = refund ? firstEvent : `COALESCE(item.provider_creation_started_at, ${firstEvent})`;
        return this.db.read(async manager => {
            const query = manager.createQueryBuilder()
                .from(refund ? CommerceRefund : CommercePayment, "item")
                .innerJoin(CommerceOrder, "ord", "ord.order_no = item.order_no")
                .leftJoin(CommerceEvent, "checked", `checked.id = (
                    SELECT audit.id FROM op_biz_order_event audit
                    WHERE audit.order_no = ord.order_no AND audit.${correlation} = ${id}
                        AND audit.type = :checkedType
                    ORDER BY audit.created_at DESC, audit.id DESC LIMIT 1
                )`)
                .select(id, "id").addSelect("item.status", "status").addSelect("item.amount_minor", "amountMinor")
                .addSelect("item.currency", "currency").addSelect("ord.order_no", "orderNo")
                .addSelect("ord.connection_id", "connectionId").addSelect(attemptMode, "mode")
                .addSelect(started, "startedAt").addSelect("checked.created_at", "lastCheckedAt")
                .addSelect("checked.reason", "lastFinding")
                .addSelect(refund ? "'request'" : "CASE WHEN item.provider_creation_started_at IS NOT NULL THEN 'creation' ELSE 'request' END", "startSource")
                .addSelect(refund ? "NULL" : "item.verification", "verification")
                .addSelect(refund ? "(item.request_id IS NOT NULL OR item.external_refund_id IS NOT NULL)" :
                    "ord.kind <> 'subscription_renewal'", "checkable")
                .where("ord.app_key = :appKey", { appKey })
                .setParameters({ startedType: `${eventType}_requested`, checkedType: `${eventType}_manual_check` });
            if (refund) query.andWhere("item.status IN (:...statuses) AND item.connection_id = ord.connection_id",
                { statuses: pendingRefundStatuses });
            else query.andWhere("item.status = 'pending' AND item.app_key = :appKey");
            if (mode) query.andWhere(`${attemptMode} = :mode`, { mode });
            if (connectionId) query.andWhere("ord.connection_id = :connectionId", { connectionId });
            if (minAgeMinutes !== undefined) query.andWhere(`${started} <= :ageCutoff`, {
                ageCutoff: new Date(Date.now() - minAgeMinutes * 60000).toISOString(),
            });
            const rows = await query.orderBy("CASE WHEN " + started + " IS NULL THEN 1 ELSE 0 END", "ASC")
                .addOrderBy(started, "ASC").addOrderBy(id, "ASC")
                .offset((page - 1) * pageSize).limit(pageSize + 1).getRawMany();
            const items = rows.slice(0, pageSize).map(row => ({
                ...row, kind: input.kind, amountMinor: Number(row.amountMinor), checkable: Boolean(row.checkable),
                startSource: row.startedAt ? row.startSource : null,
            }));
            return { items, hasNext: rows.length > pageSize };
        });
    }

    async checkPayment(appKey: string, orderNo: string, paymentId: string, actorId: string) {
        const connectionId = await this.db.read(async manager => {
            const order = await manager.findOne(CommerceOrder, { orderNo, appKey });
            const payment = order && order.kind !== "subscription_renewal" &&
                await manager.findOne(CommercePayment, { orderNo, appKey, paymentId });
            if (!order || !payment) throw new NotFoundException("Payment not found");
            return order.connectionId;
        });
        let finding: RecoveryFinding = "unavailable";
        try {
            await this.payments.reconcile(appKey, orderNo, { paymentId, connectionId }, result => { finding = result; });
        } catch (error) {
            finding = recoveryFinding(error);
        }
        await this.events.record({ orderNo, paymentId, actorId, eventType: "payment_manual_check",
            success: finding === "confirmed", reason: finding });
        return { finding };
    }

    async checkRefund(appKey: string, orderNo: string, refundId: string, actorId: string, resumeSubmission = false) {
        const ours = await this.db.read(async manager => {
            const order = await manager.findOne(CommerceOrder, { orderNo, appKey });
            return order && manager.findOne(CommerceRefund, { orderNo, refundId, connectionId: order.connectionId });
        });
        if (!ours || (!ours.requestId && (resumeSubmission || !ours.externalRefundId))) {
            throw new NotFoundException("Refund application not found");
        }
        let finding: RecoveryFinding;
        let refund;
        try {
            const result = await this.refunds.checkApplication(appKey, orderNo, refundId, resumeSubmission);
            refund = result.refund;
            finding = result.matched ? refund.status === "approved" ? "confirmed" :
                refund.status === "rejected" ? "failed" : "pending" : "no_match";
        } catch (error) {
            finding = recoveryFinding(error);
            if (resumeSubmission) {
                await this.events.record({ orderNo, refundId, actorId, eventType: "refund_manual_check", success: false, reason: finding });
                throw error;
            }
        }
        await this.events.record({ orderNo, refundId, actorId, eventType: "refund_manual_check",
            success: finding === "confirmed", reason: finding });
        return { finding, refund };
    }
}
