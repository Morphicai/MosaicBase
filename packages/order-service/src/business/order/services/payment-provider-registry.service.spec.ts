import { BadRequestException } from "@nestjs/common";
import { PaymentProviderRegistry } from "./payment-provider-registry.service";
import type { PaymentProvider } from "@mosaic-base/commerce-contract";

const provider = (code: string, available = true): PaymentProvider => ({
    getProviderCode: () => code,
    isAvailable: () => available,
    mode: "mock",
    pay: async request => ({ ...request, status: "pending" }),
    query: async request => ({ ...request, status: "pending" }),
});

const registry = (...providers: PaymentProvider[]) => {
    const instance = new PaymentProviderRegistry(providers);
    instance.onModuleInit();
    return instance;
};

describe("PaymentProviderRegistry", () => {
    it("dispatches to the requested provider only", () => {
        const first = provider("first");
        const second = provider("second");
        expect(registry(first, second).getProvider("second")).toBe(second);
    });

    it("rejects an unknown provider instead of falling back", () => {
        expect(() => registry(provider("first")).getProvider("missing")).toThrow("支付渠道未注册: missing");
    });

    it("rejects an unavailable provider", () => {
        expect(() => registry(provider("mock", false)).getProvider("mock")).toThrow(BadRequestException);
    });

    it("does not use an in-process provider for a missing federated capability", () => {
        const local = provider("mock");
        const instance = registry(local);
        const connection = { appKey: "demo", connectionId: "mock-shop", providerCode: "mock", mode: "mock" as const };
        expect(instance.forConnection(connection)).toBe(local);
        expect(() => instance.forConnection({ ...connection, capability: { serviceKey: "commerce-mock", scope: "commerce-provider-mock",
            capabilityId: "app.commerce-mock.payment", contractMajor: 1 } })).toThrow("Dynamic payment providers are unavailable");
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
