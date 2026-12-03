import { isEmail } from "class-validator";
import type {
    NotificationAttempt, NotificationConnection, NotificationDriver, NotificationDriverDescriptor, NotificationProviderReceipt,
    NotificationPayload, NotificationSendResult,
} from "../notification-driver";
import { UnauthorizedException } from "@nestjs/common";
import { verifyWebhookSignature } from "../notification-webhook-signature";

const endpoint = "https://api.resend.com/emails";
const providerId = /^[A-Za-z0-9_-]{1,128}$/;

export class ResendNotificationDriver implements NotificationDriver {
    readonly descriptor: NotificationDriverDescriptor = {
        key: "resend",
        label: "Resend",
        channel: "email",
        templateMode: "rendered",
        fields: [
            { key: "fromAddress", label: "Verified sender email", type: "text", required: true },
            { key: "trackingDisabled", label: "Open and click tracking disabled on the sender domain", type: "boolean" },
            { key: "apiKey", label: "API key", type: "secret", required: true },
        ],
    };

    constructor(private readonly request: typeof fetch = globalThis.fetch) {}

    validate({ settings, credentials }: NotificationConnection): void {
        if (typeof settings.fromAddress !== "string" || !isEmail(settings.fromAddress) ||
            typeof credentials.apiKey !== "string" || !/^re_[A-Za-z0-9_-]+$/.test(credentials.apiKey)) {
            throw new Error("Invalid Resend settings");
        }
    }

    validatePurpose({ settings }: NotificationConnection, purpose: "authentication" | "transactional"): void {
        if (purpose === "authentication" && settings.trackingDisabled !== true) throw new Error("Authentication requires tracking disabled");
    }

    async verifyReceipt(secret: string, rawBody: Buffer, headers: Readonly<Record<string, unknown>>): Promise<NotificationProviderReceipt | null> {
        const eventId = verifyWebhookSignature(secret, rawBody, headers["svix-id"], headers["svix-timestamp"], headers["svix-signature"]);
        if (!eventId) throw new UnauthorizedException("MESSAGE_SIGNATURE_INVALID");
        try {
            const event = JSON.parse(rawBody.toString("utf8"));
            const providerMessageId = event.data?.email_id;
            const occurredAt = new Date(event.created_at);
            if (typeof providerMessageId !== "string" || !providerId.test(providerMessageId) ||
                typeof event.created_at !== "string" || !Number.isFinite(occurredAt.valueOf()) || occurredAt.valueOf() > Date.now() + 300_000) return null;
            switch (event.type) {
                case "email.sent": return { state: "accepted", eventId, providerMessageId, occurredAt };
                case "email.delivered": return { state: "delivered", eventId, providerMessageId, occurredAt };
                case "email.bounced": return { state: "failed", code: "resend_bounced", eventId, providerMessageId, occurredAt };
                case "email.failed": return { state: "failed", code: "resend_failed", eventId, providerMessageId, occurredAt };
                default: return null;
            }
        } catch { return null; }
    }

    async send({ settings, credentials }: NotificationConnection, payload: NotificationPayload, attempt: NotificationAttempt): Promise<NotificationSendResult> {
        if (payload.channel !== "email") return { state: "rejected", code: "wrong_channel" };
        if (attempt.signal.aborted) return { state: "rejected", code: "deadline_before_dispatch" };
        try {
            const response = await this.request(endpoint, {
                method: "POST",
                redirect: "error",
                signal: attempt.signal,
                headers: {
                    Authorization: `Bearer ${credentials.apiKey}`,
                    "Content-Type": "application/json",
                    "Idempotency-Key": attempt.messageId,
                },
                body: JSON.stringify({
                    from: settings.fromAddress, to: [payload.to],
                    subject: payload.subject, text: payload.text, html: payload.html,
                }),
            });
            if (!response.ok) {
                // Supplier diagnostics may contain the recipient or message. Never surface or log them.
                void response.body?.cancel().catch(() => undefined);
                if (response.status >= 400 && response.status < 500 && ![408, 409].includes(response.status)) {
                    return { state: "rejected", code: `resend_http_${response.status}` };
                }
                return { state: "unknown", code: `resend_http_${response.status}` };
            }
            const receipt = await response.json() as { id?: unknown } | null;
            if (attempt.signal.aborted) return { state: "unknown", code: "resend_timeout" };
            if (typeof receipt?.id !== "string" || !providerId.test(receipt.id)) {
                return { state: "unknown", code: "resend_receipt_missing" };
            }
            return { state: "accepted", providerMessageId: receipt.id };
        } catch {
            return { state: "unknown", code: attempt.signal.aborted ? "resend_timeout" : "resend_transport_unknown" };
        }
    }
}
