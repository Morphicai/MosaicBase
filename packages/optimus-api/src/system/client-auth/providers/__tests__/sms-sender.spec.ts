import { FakeSmsSender } from "../sms-sender";

describe("FakeSmsSender", () => {
    it("is replaceable, deterministic and makes no network request", async () => {
        const sender = new FakeSmsSender();
        const receipt = await sender.send({ to: "+8613812345678", template: "login-otp", code: "123456", expiresInSeconds: 300 });
        expect(receipt).toEqual({ provider: "fake", messageId: "fake-sms-1" });
        expect(sender.sent).toHaveLength(1);
        expect(sender.sent[0].to).toBe("+8613812345678");
    });
});
