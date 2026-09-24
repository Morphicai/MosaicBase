/**
 * SMS boundary for phone-otp. Real vendors are deliberately not selected yet: callers depend
 * on this tiny contract and production startup must opt in to a concrete sender later.
 */
export interface SmsSendRequest {
    to: string;
    template: "login-otp" | "link-phone" | "change-phone";
    code: string;
    expiresInSeconds: number;
}

export interface SmsSendReceipt {
    provider: string;
    messageId: string;
}

export interface SmsSender {
    send(request: SmsSendRequest): Promise<SmsSendReceipt>;
}

/** Test/dev-only sender. It stores nothing globally and never emits a real network request. */
export class FakeSmsSender implements SmsSender {
    readonly sent: Array<Omit<SmsSendRequest, "code"> & { code: string; messageId: string }> = [];

    async send(request: SmsSendRequest): Promise<SmsSendReceipt> {
        const messageId = `fake-sms-${this.sent.length + 1}`;
        this.sent.push({ ...request, messageId });
        return { provider: "fake", messageId };
    }
}

export const SMS_SENDER = "AUTH_SMS_SENDER";
