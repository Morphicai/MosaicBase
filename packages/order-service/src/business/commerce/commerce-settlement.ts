import { ConflictException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import type { OrderEventService } from "../order/services/order-event.service";
import { allocateDeliveryPosition } from "./commerce-delivery.service";
import { CommerceFulfillment, CommerceOrder, CommercePayment } from "./commerce.entity";

export const SUCCESSFUL_PAYMENT_SLOT = 2;

export async function settlePayment(manager: EntityManager, events: OrderEventService, order: CommerceOrder,
    payment: CommercePayment, paidAt: string): Promise<void> {
    const updated = await manager.update(CommerceOrder, { orderNo: order.orderNo, appKey: order.appKey, status: "pending" },
        { status: "paid", paidAt });
    if (!updated.affected) throw new ConflictException("Order already has a successful payment");
    const serviceKey = order.product.fulfillmentServiceKey;
    const delivery = serviceKey ? await allocateDeliveryPosition(manager, "fulfillments", order.appKey, serviceKey, payment.mode) : {};
    if (serviceKey || payment.mode === "mock") {
        await manager.insert(CommerceFulfillment, { orderNo: order.orderNo, status: "pending", attempts: 0,
            paymentMode: payment.mode, ...delivery });
    }
    await events.record({ orderNo: order.orderNo, paymentId: payment.paymentId, eventType: "payment_verified", success: true }, manager);
}
