import { OrderFulfillmentService } from "./order-fulfillment.service";
import { OrderFulfillmentStatus } from "../entities/order-fulfillment.entity";
import { OrderStatus } from "../entities/order.entity";

describe("OrderFulfillmentService", () => {
    it("does not fulfill a pending order", async () => {
        const repository = { findOne: jest.fn() };
        const registry = { resolveFulfillmentKey: jest.fn(), hasHandler: jest.fn() };
        const service = new OrderFulfillmentService(repository as any, registry as any, {} as any);

        const result = await service.fulfill({ orderNo: "order-1", productId: "product", status: OrderStatus.PENDING } as any);

        expect(result).toEqual({
            success: false,
            status: OrderFulfillmentStatus.FAILED,
            message: "订单状态不允许履约: pending",
        });
        expect(repository.findOne).not.toHaveBeenCalled();
    });
});
