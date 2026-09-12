import crypto from "crypto";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { PaymentCallbackRawParams, PaymentCallbackService } from "./payment-callback.service";

const KEY = "unit-test-payment-key";
const makeService = () => new PaymentCallbackService({ get: () => KEY } as any);
const base = (): PaymentCallbackRawParams => ({
  orderNo: "order-test-1",
  uid: "user-test-1",
  amount: 1,
  payTime: new Date().toISOString(),
  sign: "",
  timestamp: Math.floor(Date.now() / 1000).toString(),
});
const sign = (params: PaymentCallbackRawParams) => {
  const values = {
    amount: params.amount,
    orderNo: params.orderNo,
    payTime: params.payTime,
    timestamp: params.timestamp,
    uid: params.uid,
  };
  return crypto.createHmac("sha256", KEY)
    .update(Object.keys(values).sort().map((key) => `${key}=${values[key]}`).join("&"))
    .digest("hex");
};

describe("PaymentCallbackService", () => {
  it("accepts a fresh valid signed callback", async () => {
    const params = base();
    params.sign = sign(params);
    const result = await makeService().processCallback(params);
    expect(result.success).toBe(true);
    expect(result.data.orderNo).toBe(params.orderNo);
    expect(result.data.amount).toBe(1);
  });

  it("rejects an invalid signature", async () => {
    await expect(makeService().processCallback({ ...base(), sign: "invalid" }))
      .rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects an expired timestamp before signature verification", async () => {
    await expect(makeService().processCallback({ ...base(), timestamp: "1", sign: "invalid" }))
      .rejects.toBeInstanceOf(UnauthorizedException);
  });

  it("rejects missing required fields", async () => {
    await expect(makeService().processCallback({ ...base(), amount: 0, sign: "invalid" }))
      .rejects.toBeInstanceOf(BadRequestException);
  });
});
