import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import type { FulfillmentView } from "@mosaic-base/commerce-contract";
import { CommerceDatabase } from "./commerce.database";
import { CommerceFulfillment, CommerceOrder } from "./commerce.entity";
import { OrderEventService } from "../order/services/order-event.service";

@Injectable()
export class CommerceFulfillmentService {
    constructor(private readonly db: CommerceDatabase, private readonly events: OrderEventService) {}

    private mockReceipt(orderNo: string) {
        return `mock:${orderNo}`;
    }

    async deliver(appKey: string, orderNo: string, retry = false, actorId?: string): Promise<FulfillmentView | null> {
        return this.db.transaction(async manager => {
            const order = await manager.findOne(CommerceOrder, { appKey, orderNo, status: "paid" });
            if (!order) throw new NotFoundException("Paid order not found");
            const task = await manager.findOne(CommerceFulfillment, { orderNo });
            if (!task) return null;
            if (order.product.fulfillmentServiceKey || task.paymentMode !== "mock" ||
                (task.status !== "pending" && !(retry && task.status === "failed"))) return this.view(task);

            const attempts = task.attempts + 1;
            const claim = await manager.update(CommerceFulfillment,
                { orderNo, status: task.status, attempts: task.attempts }, { status: "processing", attempts });
            if (!claim.affected) {
                const current = await manager.findOne(CommerceFulfillment, { orderNo });
                return current ? this.view(current) : null;
            }

            let receipt: string | null = null;
            let error: string | null = null;
            try {
                receipt = this.mockReceipt(orderNo);
                if (!receipt || receipt.length > 80) throw new Error("Invalid receipt");
            } catch {
                error = "Sample fulfillment failed";
                receipt = null;
            }
            const status = error ? "failed" : "succeeded";
            const fulfilledAt = error ? null : new Date().toISOString();
            const result: FulfillmentView = { status, attempts, error, receipt, fulfilledAt };
            await manager.update(CommerceFulfillment, { orderNo }, result);
            await this.events.record({ orderNo, eventType: error ? "fulfillment_failed" : "fulfillment_succeeded",
                actorId, success: !error, reason: error }, manager);
            return result;
        });
    }

    async report(appKey: string, orderNo: string, serviceKey: string, receipt: string): Promise<FulfillmentView> {
        if (!receipt.trim() || receipt.length > 80) throw new BadRequestException("Invalid fulfillment receipt");
        return this.db.transaction(async manager => {
            const order = await manager.findOne(CommerceOrder, { appKey, orderNo, status: "paid" });
            const task = order?.product.fulfillmentServiceKey === serviceKey &&
                await manager.findOne(CommerceFulfillment, { orderNo });
            if (!task || task.deliveryPosition == null) throw new NotFoundException("Fulfillment task not found");

            const result: FulfillmentView = {
                status: "succeeded", attempts: task.attempts + 1, error: null, receipt,
                fulfilledAt: new Date().toISOString(),
            };
            const applied = await manager.update(CommerceFulfillment, { orderNo, status: "pending" }, result);
            if (!applied.affected) {
                const existing = await manager.findOne(CommerceFulfillment, { orderNo });
                if (existing?.status === "succeeded" && existing.receipt === receipt) return this.view(existing);
                throw new ConflictException("Fulfillment result has already been recorded");
            }
            await this.events.record({ orderNo, eventType: "fulfillment_succeeded", success: true }, manager);
            return result;
        });
    }

    private view(task: CommerceFulfillment): FulfillmentView {
        const { status, attempts, error, receipt, fulfilledAt } = task;
        return { status, attempts, error, receipt, fulfilledAt };
    }
}
