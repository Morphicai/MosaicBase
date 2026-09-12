import { IPaymentProvider } from "./payment-provider.interface";

describe("IPaymentProvider callback contract", () => {
    it("requires an unparsed Buffer as the callback body", () => {
        const verify: IPaymentProvider["verifyCallback"] = async (_headers, rawBody) => {
            rawBody.toString("utf8");
            return {} as any;
        };

        // @ts-expect-error Provider adapters must receive raw bytes, not a parsed DTO.
        verify({}, { orderNo: "order-1", uid: "user-1" });
        expect(verify).toEqual(expect.any(Function));
    });
});
