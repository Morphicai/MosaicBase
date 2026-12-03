import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { createHash } from "node:crypto";
import { messageObject } from "./notification-render";
import { verifyWebhookSignature, webhookSigningKey } from "./notification-webhook-signature";

export function normalizeSupabaseSigningSecret(value: unknown) {
    if (typeof value !== "string") throw new BadRequestException("MESSAGE_HOOK_SECRET_INVALID");
    const secret = value.trim().replace(/^v1,/, "");
    const bytes = webhookSigningKey(secret);
    if (!bytes) throw new BadRequestException("MESSAGE_HOOK_SECRET_INVALID");
    return { secret: "whsec_" + bytes.toString("base64"), digest: createHash("sha256").update(bytes).digest("hex") };
}

export function readSupabaseSms(secret: string, body: Buffer, headers: Readonly<Record<string, unknown>>, legacyLogin: boolean) {
    const id = verifyWebhookSignature(secret, body, headers["webhook-id"], headers["webhook-timestamp"], headers["webhook-signature"]);
    if (!id) throw new UnauthorizedException("MESSAGE_HOOK_SIGNATURE_INVALID");
    let payload: Record<string, unknown>;
    try { payload = messageObject(JSON.parse(body.toString("utf8"))); }
    catch { throw new BadRequestException("MESSAGE_HOOK_PAYLOAD_INVALID"); }
    const sms = messageObject(payload.sms);
    if (payload.metadata !== undefined) {
        const { name } = messageObject(payload.metadata);
        if (name !== undefined && name !== "send-sms") throw new BadRequestException("MESSAGE_HOOK_PAYLOAD_INVALID");
    }
    let target = sms.phone;
    if (!Object.hasOwn(sms, "phone") && legacyLogin) {
        // Old versions omitted the actual destination. The operator must verify
        // this project's login-only flow before enabling compatibility.
        if (sms.sms_type && !["sms", "login", "signup"].includes(String(sms.sms_type))) {
            throw new BadRequestException("MESSAGE_HOOK_TARGET_INVALID");
        }
        target = messageObject(payload.user).phone;
    }
    if (typeof target !== "string" || !/^\+?[1-9]\d{7,14}$/.test(target)) throw new BadRequestException("MESSAGE_HOOK_TARGET_INVALID");
    if (typeof sms.otp !== "string" || !/^\d{4,10}$/.test(sms.otp)) throw new BadRequestException("MESSAGE_HOOK_CODE_INVALID");
    return {
        id, recipient: target.startsWith("+") ? target : "+" + target, code: sms.otp,
        fingerprint: createHash("sha256").update(body).digest("hex"),
    };
}
