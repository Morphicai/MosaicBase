import { createHmac, timingSafeEqual } from "node:crypto";

const maxClockSkewSeconds = 300;
const signingKey = /^whsec_([A-Za-z0-9+/]{32,96}={0,2})$/;

export function webhookSigningKey(secret: string): Buffer | undefined {
    const matched = signingKey.exec(secret);
    if (!matched) return;
    const key = Buffer.from(matched[1], "base64");
    if (key.length >= 24 && key.toString("base64").replace(/=+$/, "") === matched[1].replace(/=+$/, "")) return key;
}

/** Only authenticates the byte sequence; each provider separately decodes its payload. */
export function verifyWebhookSignature(secret: string, raw: Buffer, id: unknown, timestamp: unknown, signature: unknown): string | undefined {
    if (!Buffer.isBuffer(raw) || !raw.length || raw.length > 32768 ||
        typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id) ||
        typeof timestamp !== "string" || !/^\d{1,12}$/.test(timestamp) ||
        Math.abs(Date.now() / 1000 - Number(timestamp)) > maxClockSkewSeconds ||
        typeof signature !== "string" || signature.length > 1024) return;
    const key = webhookSigningKey(secret);
    if (!key) return;
    const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(raw).digest();
    return signature.split(" ").some(part => {
        if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(part)) return false;
        return timingSafeEqual(expected, Buffer.from(part.slice(3), "base64"));
    }) ? id : undefined;
}
