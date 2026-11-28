/**
 * SMS boundary for phone-otp. Real vendors are deliberately not selected yet: callers depend
 * on this tiny contract and production startup must opt in to a concrete sender later.
 */
export interface SmsSendRequest {
    to: string;
    template: "login-otp" | "link-phone" | "change-phone" | "account-change-notice";
    code?: string;
    expiresInSeconds?: number;
}

export interface SmsSendReceipt {
    provider: string;
    messageId: string;
}

export interface SmsSender {
    isReady(): boolean;
    send(request: SmsSendRequest): Promise<SmsSendReceipt>;
}

/** No vendor is selected by the platform; a deployment must install one explicitly. */
export class UnconfiguredSmsSender implements SmsSender {
    isReady(): boolean { return false; }
    async send(): Promise<SmsSendReceipt> { throw new Error("SMS delivery is unavailable"); }
}

/** Test/dev-only sender. It stores nothing globally and never emits a real network request. */
export class FakeSmsSender implements SmsSender {
    readonly sent: Array<SmsSendRequest & { messageId: string }> = [];

    isReady(): boolean { return true; }

    async send(request: SmsSendRequest): Promise<SmsSendReceipt> {
        const messageId = `fake-sms-${this.sent.length + 1}`;
        this.sent.push({ ...request, messageId });
        return { provider: "fake", messageId };
    }
}

export const SMS_SENDER = "AUTH_SMS_SENDER";
