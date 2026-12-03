import { createHash, createHmac, randomUUID } from "node:crypto";
import type {
    NotificationAttempt, NotificationConnection, NotificationDriver, NotificationDriverDescriptor,
    NotificationPayload, NotificationProviderReceipt, NotificationSendResult,
} from "../notification-driver";

const host = "dysmsapi.aliyuncs.com";
const algorithm = "ACS3-HMAC-SHA256";
const bizId = /^[0-9]{1,32}\^[0-9]{1,32}$/;
const definiteRejections = new Set([
    "isv.MOBILE_NUMBER_ILLEGAL", "isv.SMS_TEMPLATE_ILLEGAL", "isv.SMS_SIGNATURE_ILLEGAL",
    "isv.TEMPLATE_MISSING_PARAMETERS", "isv.INVALID_PARAMETERS", "isv.BUSINESS_LIMIT_CONTROL",
    "isv.AMOUNT_NOT_ENOUGH", "isv.OUT_OF_SERVICE", "isv.SMS_CONTENT_ILLEGAL",
    "InvalidAccessKeyId.NotFound", "SignatureDoesNotMatch", "Forbidden.RAM",
]);

export class AliyunSmsDriver implements NotificationDriver {
    readonly descriptor: NotificationDriverDescriptor = {
        key: "aliyun-sms", label: "阿里云短信", channel: "sms", templateMode: "approved",
        fields: [
            { key: "accessKeyId", label: "AccessKey ID", type: "secret", required: true },
            { key: "accessKeySecret", label: "AccessKey Secret", type: "secret", required: true },
        ],
    };

    constructor(private readonly request: typeof fetch = globalThis.fetch) {}

    validate({ credentials }: NotificationConnection): void {
        if (!/^[A-Za-z0-9]{8,128}$/.test(credentials.accessKeyId ?? "") ||
            !/^[A-Za-z0-9/+_=.-]{12,256}$/.test(credentials.accessKeySecret ?? "")) throw new Error("Invalid Aliyun credentials");
    }

    async send(connection: NotificationConnection, payload: NotificationPayload, attempt: NotificationAttempt): Promise<NotificationSendResult> {
        if (payload.channel !== "sms" || !("templateId" in payload)) return { state: "rejected", code: "aliyun_template_required" };
        if (attempt.signal.aborted) return { state: "rejected", code: "deadline_before_dispatch" };
        const phone = aliyunPhone(payload.to);
        if (!phone || !/^SMS_[0-9]{1,30}$/.test(payload.templateId) || !payload.signature.trim()) {
            return { state: "rejected", code: "aliyun_invalid_request" };
        }
        try {
            const response = await this.rpc(connection, "SendSms", {
                PhoneNumbers: phone, SignName: payload.signature, TemplateCode: payload.templateId,
                TemplateParam: JSON.stringify(payload.variables), OutId: attempt.messageId,
            }, attempt.signal);
            if (response.ok && response.data?.Code === "OK" && typeof response.data.BizId === "string" && bizId.test(response.data.BizId)) {
                return { state: "accepted", providerMessageId: response.data.BizId };
            }
            if (definiteRejections.has(response.data?.Code) && response.status < 500) {
                return { state: "rejected", code: "aliyun_" + response.data.Code.replace(/^isv\./, "").replace(/\./g, "_").toLowerCase() };
            }
            return { state: "unknown", code: "aliyun_receipt_unconfirmed" };
        } catch {
            return { state: "unknown", code: attempt.signal.aborted ? "aliyun_deadline" : "aliyun_transport_unknown" };
        }
    }

    async queryReceipt(connection: NotificationConnection, query: {
        providerMessageId: string; destination: string; submittedAt: Date; messageId: string;
    }, signal: AbortSignal): Promise<NotificationProviderReceipt | null> {
        const phone = aliyunPhone(query.destination);
        if (!phone || !bizId.test(query.providerMessageId)) return null;
        const { ok, data } = await this.rpc(connection, "QuerySendDetails", {
            PhoneNumber: phone, BizId: query.providerMessageId, SendDate: chinaDate(query.submittedAt),
            PageSize: "10", CurrentPage: "1",
        }, signal);
        if (!ok || data?.Code !== "OK") throw new Error("Aliyun status unavailable");
        const details = data.SmsSendDetailDTOs?.SmsSendDetailDTO;
        if (!Array.isArray(details)) return null;
        const matched = details.filter(row => row?.OutId === query.messageId &&
            typeof row.PhoneNum === "string" && row.PhoneNum.replace(/^\+?86(?=1[0-9]{10}$)/, "").replace(/^\+/, "") === phone);
        if (matched.length !== 1) return null;
        const row = matched[0];
        const state = Number(row.SendStatus) === 3 ? "delivered" : Number(row.SendStatus) === 2 ? "failed" : null;
        if (!state || typeof row.ReceiveDate !== "string" || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(row.ReceiveDate)) return null;
        const occurredAt = new Date(row.ReceiveDate.replace(" ", "T") + "+08:00");
        if (!Number.isFinite(occurredAt.valueOf()) || occurredAt.valueOf() > Date.now() + 300_000) return null;
        return {
            eventId: `aliyun:${query.providerMessageId}:${state}:${occurredAt.valueOf()}`,
            providerMessageId: query.providerMessageId, occurredAt, state,
            ...(state === "failed" ? { code: "aliyun_delivery_failed" } : {}),
        };
    }

    private async rpc(connection: NotificationConnection, action: "SendSms" | "QuerySendDetails",
        parameters: Record<string, string>, signal: AbortSignal) {
        // RPC supports form-encoded POST parameters. Keep the phone and code out of URLs.
        const body = new URLSearchParams(parameters).toString();
        const payloadHash = sha256(body);
        const headers = {
            "content-type": "application/x-www-form-urlencoded",
            host,
            "x-acs-action": action,
            "x-acs-content-sha256": payloadHash,
            "x-acs-date": new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
            "x-acs-signature-nonce": randomUUID(),
            "x-acs-version": "2017-05-25",
        };
        const names = Object.keys(headers).sort();
        const canonical = ["POST", "/", "", names.map(key => `${key}:${headers[key]}\n`).join(""), names.join(";"), payloadHash].join("\n");
        const signature = createHmac("sha256", connection.credentials.accessKeySecret)
            .update(`${algorithm}\n${sha256(canonical)}`).digest("hex");
        const response = await this.request(`https://${host}/`, {
            method: "POST", redirect: "error", signal, body,
            headers: { ...headers, Authorization: `${algorithm} Credential=${connection.credentials.accessKeyId},SignedHeaders=${names.join(";")},Signature=${signature}` },
        });
        const data = await response.json() as { Code?: string; BizId?: unknown; SmsSendDetailDTOs?: { SmsSendDetailDTO?: unknown } };
        return { ok: response.ok, status: response.status, data };
    }
}

function aliyunPhone(phone: string) {
    if (!/^\+[1-9]\d{7,14}$/.test(phone)) return null;
    return phone.replace(/^\+86(?=1\d{10}$)/, "").replace(/^\+/, "");
}

function chinaDate(date: Date) {
    return new Date(date.valueOf() + 8 * 3600_000).toISOString().slice(0, 10).replace(/-/g, "");
}

function sha256(value: string) { return createHash("sha256").update(value).digest("hex"); }
