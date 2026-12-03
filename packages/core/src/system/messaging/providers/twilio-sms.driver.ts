import type {
    NotificationAttempt, NotificationConnection, NotificationDriver, NotificationDriverDescriptor, NotificationPayload,
    NotificationProviderReceipt, NotificationSendResult,
} from "../notification-driver";

const accountSid = /^AC[0-9a-fA-F]{32}$/;
const apiKeySid = /^SK[0-9a-fA-F]{32}$/;
const serviceSid = /^MG[0-9a-fA-F]{32}$/;
const messageSid = /^SM[0-9a-fA-F]{32}$/;
const e164 = /^\+[1-9]\d{7,14}$/;

export class TwilioSmsDriver implements NotificationDriver {
    readonly descriptor: NotificationDriverDescriptor = {
        key: "twilio-sms", label: "Twilio", channel: "sms", templateMode: "rendered",
        fields: [
            { key: "accountSid", label: "Account SID", type: "text", required: true },
            { key: "sender", label: "Twilio phone number (+…) or Messaging Service SID (MG…)", type: "text", required: true },
            { key: "apiKeySid", label: "API Key SID", type: "secret", required: true },
            { key: "apiKeySecret", label: "API Key Secret", type: "secret", required: true },
        ],
    };

    constructor(private readonly request: typeof fetch = globalThis.fetch) {}

    validate({ settings, credentials }: NotificationConnection) {
        const sender = String(settings.sender);
        if (!accountSid.test(String(settings.accountSid)) || (!serviceSid.test(sender) && !e164.test(sender)) ||
            !apiKeySid.test(credentials.apiKeySid ?? "") || !/^[\x21-\x7e]{12,256}$/.test(credentials.apiKeySecret ?? "")) {
            throw new Error("Invalid Twilio configuration");
        }
    }

    credentialDestination({ accountSid: account }: NotificationConnection["settings"]) {
        return String(account);
    }

    /**
     * Verify the credential pair against the Messages endpoint. Trial accounts may not read the Accounts
     * endpoint (70004), but listing Messages is permitted and proves the API key and account belong together.
     */
    async check(connection: NotificationConnection, signal: AbortSignal): Promise<void> {
        const response = await this.request(`${this.messagesUrl(connection)}.json?PageSize=1`, {
            method: "GET", headers: this.headers(connection), signal, redirect: "error",
        });
        void response.body?.cancel().catch(() => undefined);
        if (!response.ok) throw new Error(`twilio_check_http_${response.status}`);
    }

    async send(connection: NotificationConnection, payload: NotificationPayload, attempt: NotificationAttempt): Promise<NotificationSendResult> {
        if (payload.channel !== "sms" || !("text" in payload) || !e164.test(payload.to) || !payload.text.trim() || payload.text.length > 1600) {
            return { state: "rejected", code: "twilio_invalid_payload" };
        }
        if (attempt.signal.aborted) return { state: "rejected", code: "deadline_before_dispatch" };
        const sender = String(connection.settings.sender);
        const body = new URLSearchParams({ To: payload.to, Body: payload.text, [serviceSid.test(sender) ? "MessagingServiceSid" : "From"]: sender });
        try {
            const response = await this.request(`${this.messagesUrl(connection)}.json`, {
                method: "POST", headers: this.headers(connection), signal: attempt.signal, redirect: "error", body,
            });
            if (!response.ok) {
                void response.body?.cancel().catch(() => undefined);
                const state = response.status >= 400 && response.status < 500 && ![408, 409, 425].includes(response.status) ? "rejected" : "unknown";
                return { state, code: `twilio_http_${response.status}` };
            }
            const data = await response.json() as { sid?: unknown } | null;
            if (attempt.signal.aborted || typeof data?.sid !== "string" || !messageSid.test(data.sid)) {
                return { state: "unknown", code: "twilio_receipt_unconfirmed" };
            }
            return { state: "accepted", providerMessageId: data.sid };
        } catch {
            return { state: "unknown", code: attempt.signal.aborted ? "twilio_deadline" : "twilio_transport_unknown" };
        }
    }

    async queryReceipt(connection: NotificationConnection, query: { providerMessageId: string; destination: string },
        signal: AbortSignal): Promise<NotificationProviderReceipt | null> {
        if (!messageSid.test(query.providerMessageId)) return null;
        const response = await this.request(`${this.messagesUrl(connection)}/${query.providerMessageId}.json`, {
            headers: this.headers(connection), signal, redirect: "error",
        });
        if (!response.ok) { void response.body?.cancel().catch(() => undefined); throw new Error("Twilio status unavailable"); }
        const data = await response.json() as { sid?: unknown; to?: unknown; status?: unknown; date_updated?: unknown; error_code?: unknown } | null;
        if (data?.sid !== query.providerMessageId || data.to !== query.destination || typeof data.date_updated !== "string") return null;
        const state = data.status === "delivered" ? "delivered" : ["failed", "undelivered", "canceled"].includes(String(data.status)) ? "failed" : null;
        const occurredAt = new Date(data.date_updated);
        if (!state || !Number.isFinite(occurredAt.valueOf()) || occurredAt.valueOf() > Date.now() + 300_000) return null;
        const code = Number.isInteger(data.error_code) && Number(data.error_code) > 0 ? `twilio_${data.error_code}` : "twilio_delivery_failed";
        return { eventId: `twilio:${query.providerMessageId}:${state}:${occurredAt.valueOf()}`,
            providerMessageId: query.providerMessageId, state, occurredAt, ...(state === "failed" ? { code } : {}) };
    }

    private messagesUrl({ settings }: NotificationConnection) {
        return `https://api.twilio.com/2010-04-01/Accounts/${settings.accountSid}/Messages`;
    }

    private headers({ credentials }: NotificationConnection) {
        const authorization = Buffer.from(`${credentials.apiKeySid}:${credentials.apiKeySecret}`).toString("base64");
        return { Authorization: `Basic ${authorization}` };
    }
}
