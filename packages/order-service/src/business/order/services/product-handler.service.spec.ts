import { ProductFulfillmentRegistry } from "./product-handler.service";
import { IProductFulfillmentHandler } from "../interfaces/product-handler.interface";
import { OrderEntity } from "../entities/order.entity";

const handler = (key: string, success = true): IProductFulfillmentHandler => ({
    getFulfillmentKey: () => key,
    validate: async () => true,
    handle: async () => ({ success, message: success ? "fulfilled" : "failed" }),
});

describe("ProductFulfillmentRegistry", () => {
    it("registers and dispatches by fulfillment key", async () => {
        const first = handler("first");
        const second = handler("second");
        const registry = new ProductFulfillmentRegistry(first as any, second as any);
        registry.onModuleInit();

        const result = await registry.handleOrder({ productId: "PRODUCT", productSnapshot: { fulfillmentKey: "second" } } as any);
        expect(result).toEqual({ success: true, message: "fulfilled" });
        expect(registry.hasHandler("first")).toBe(true);
    });

    it("uses the immutable legacy mapping only when a snapshot is absent", async () => {
        const registry = new ProductFulfillmentRegistry(handler("multi-region-create-role") as any, handler("create-guild") as any);
        registry.onModuleInit();

        expect(registry.resolveFulfillmentKey({ productId: "CHARACTER_ALL_SERVER" } as OrderEntity)).toBe(
            "multi-region-create-role",
        );
        expect(registry.resolveFulfillmentKey({ productId: "PRODUCT", productSnapshot: { fulfillmentKey: "second" } } as any)).toBe(
            "second",
        );
    });

    it("returns a failed result when no handler is registered", async () => {
        const registry = new ProductFulfillmentRegistry(handler("first") as any, handler("second") as any);
        registry.onModuleInit();
        const result = await registry.handleOrder({ productId: "PRODUCT", productSnapshot: { fulfillmentKey: "missing" } } as any);
        expect(result.success).toBe(false);
        expect(result.message).toContain("missing");
    });

    it("rejects duplicate fulfillment keys during initialization", () => {
        const registry = new ProductFulfillmentRegistry(handler("same") as any, handler("same") as any);
        expect(() => registry.onModuleInit()).toThrow("履约处理器 key 重复");
    });
});
