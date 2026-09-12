import crypto from "crypto";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { MockPaymentProvider } from "./mock-payment.service";
import { PaymentCallbackRequest } from "../interfaces/payment-provider.interface";

const KEY = "unit-test-payment-key";
const makeProvider = () =>
    new MockPaymentProvider({
        get: (name: string) => (name === "NODE_ENV" ? "development" : KEY),
    } as any);
const base = (): PaymentCallbackRequest => ({
    orderNo: "order-test-1",
    uid: "user-test-1",
    amount: 1,
    payTime: new Date().toISOString(),
    sign: "",
    timestamp: Math.floor(Date.now() / 1000).toString(),
});
const sign = (params: PaymentCallbackRequest) => {
    const values: Record<string, any> = {
        amount: params.amount,
        orderNo: params.orderNo,
        payTime: params.payTime,
        timestamp: params.timestamp,
        uid: params.uid,
    };
    if (params.platformOrderNo) values.platformOrderNo = params.platformOrderNo;
    if (params.extrasParams) values.extrasParams = JSON.stringify(params.extrasParams);
    return crypto
        .createHmac("sha256", KEY)
        .update(Object.keys(values).sort().map((key) => `${key}=${values[key]}`).join("&"))
        .digest("hex");
};
const body = (params: PaymentCallbackRequest) => Buffer.from(JSON.stringify(params));

// 保留原测试文件名，避免丢失已有回调验签覆盖；实现已迁移到 MockPaymentProvider。
describe("MockPaymentProvider.verifyCallback", () => {
    it("creates a pending payment credential; confirmation is a separate step", async () => {
        const credential = await makeProvider().createPayment({ orderNo: "order-test-1" } as any);
        expect(credential.status).toBe("pending");
        expect(credential.providerCode).toBe("mock");
    });

    it("accepts a fresh valid signed callback", async () => {
        const params = base();
        params.sign = sign(params);
        const result = await makeProvider().verifyCallback({}, body(params));
        expect(result.orderNo).toBe(params.orderNo);
        expect(result.amount).toBe(1);
    });

    it("rejects an invalid signature", async () => {
        await expect(makeProvider().verifyCallback({}, body({ ...base(), sign: "invalid" }))).rejects.toBeInstanceOf(
            UnauthorizedException,
        );
    });

    it("rejects an expired timestamp before signature verification", async () => {
        await expect(
            makeProvider().verifyCallback({}, body({ ...base(), timestamp: "1", sign: "invalid" })),
        ).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it("rejects missing required fields", async () => {
        await expect(
            makeProvider().verifyCallback({}, body({ ...base(), amount: 0, sign: "invalid" })),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it("is unavailable outside development", async () => {
        const provider = new MockPaymentProvider({ get: () => "production" } as any);
        expect(provider.isAvailable()).toBe(false);
        await expect(provider.createPayment({} as any)).rejects.toBeInstanceOf(BadRequestException);
    });
});
