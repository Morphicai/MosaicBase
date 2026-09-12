import { BadRequestException } from "@nestjs/common";
import { PaymentProviderRegistry } from "./payment-provider-registry.service";
import { IPaymentProvider, PaymentCallbackHeaders, PaymentCredential, PaymentQueryResult } from "../interfaces/payment-provider.interface";
import { OrderEntity, OrderStatus } from "../entities/order.entity";

const order = { orderNo: "order-1", status: OrderStatus.PENDING } as OrderEntity;

const provider = (code: string, available = true): IPaymentProvider => ({
    getProviderCode: () => code,
    isAvailable: () => available,
    createPayment: async (): Promise<PaymentCredential> => ({ providerCode: code, status: "pending" }),
    verifyCallback: async (_headers: PaymentCallbackHeaders, _body: Buffer) => ({
        orderNo: order.orderNo,
        uid: "user-1",
        amount: 1,
        payTime: new Date(),
    }),
    queryStatus: async (): Promise<PaymentQueryResult> => ({ providerCode: code, status: order.status }),
});

const registry = (...providers: IPaymentProvider[]) => {
    const instance = new PaymentProviderRegistry(providers);
    instance.onModuleInit();
    return instance;
};

describe("PaymentProviderRegistry", () => {
    it("dispatches to the requested provider only", async () => {
        const first = provider("first");
        const second = provider("second");
        const result = await registry(first, second).createPayment("second", order);
        expect(result.providerCode).toBe("second");
    });

    it("rejects an unknown provider instead of falling back", () => {
        expect(() => registry(provider("first")).getProvider("missing")).toThrow("支付渠道未注册: missing");
    });

    it("rejects an unavailable provider", () => {
        expect(() => registry(provider("mock", false)).getProvider("mock")).toThrow(BadRequestException);
    });

    it("selects the only available provider when no code is given", () => {
        expect(registry(provider("mock")).selectProvider().getProviderCode()).toBe("mock");
    });

    it("requires an explicit provider when multiple providers are available", () => {
        expect(() => registry(provider("first"), provider("second")).selectProvider()).toThrow("多个可用");
    });

    it("rejects duplicate provider codes at initialization", () => {
        expect(() => registry(provider("mock"), provider("mock"))).toThrow("providerCode 重复");
    });
});
