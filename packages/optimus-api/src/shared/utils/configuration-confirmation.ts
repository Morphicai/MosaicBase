import { BadRequestException, ForbiddenException, ServiceUnavailableException } from "@nestjs/common";
import { createHash, createHmac, timingSafeEqual } from "crypto";

type Audience = "i18n-import-preview" | "site-language-impact";
export interface ConfigurationBinding {
    aud: Audience; actorId: string; revision: number; inputDigest: string; effectDigest: string;
    namespace?: string; mode?: "merge" | "replace";
}
function secret(): string {
    const value = process.env.MOSAIC_PREVIEW_SECRET || (process.env.NODE_ENV !== "production" ? "mosaic-preview-dev" : "");
    if (!value) throw new ServiceUnavailableException("CONFIGURATION_CONFIRMATION_UNAVAILABLE");
    return value;
}
export function configurationDigest(value: unknown): string {
    const sort = (item: any): any => Array.isArray(item) ? item.map(sort) : item && typeof item === "object" ? Object.fromEntries(Object.keys(item).filter(key => item[key] !== undefined).sort().map(key => [key, sort(item[key])])) : item;
    return createHash("sha256").update(JSON.stringify(sort(value))).digest("hex");
}
export function issueConfigurationConfirmation(binding: ConfigurationBinding): string {
    if (!binding.actorId || binding.actorId.length > 64) throw new BadRequestException("CONFIGURATION_ACTOR_REQUIRED");
    const json = JSON.stringify({ ...binding, expiresAt: Date.now() + 15 * 60 * 1000 });
    return Buffer.from(json).toString("base64url") + "." + createHmac("sha256", secret()).update(json).digest("base64url");
}
export function verifyConfigurationConfirmation(token: unknown, aud: Audience, actorId: string): ConfigurationBinding {
    if (typeof token !== "string" || token.length > 2048) throw new BadRequestException("CONFIGURATION_CONFIRMATION_REQUIRED");
    const [encoded, signature, extra] = token.split(".");
    if (extra !== undefined || !/^[A-Za-z0-9_-]+$/.test(encoded || "") || !/^[A-Za-z0-9_-]{43}$/.test(signature || "")) throw new BadRequestException("CONFIGURATION_CONFIRMATION_INVALID");
    let json: string, payload: any;
    try { json = Buffer.from(encoded, "base64url").toString("utf8"); payload = JSON.parse(json); }
    catch { throw new BadRequestException("CONFIGURATION_CONFIRMATION_INVALID"); }
    const expected = createHmac("sha256", secret()).update(json).digest(), supplied = Buffer.from(signature, "base64url");
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected) || payload?.aud !== aud || !Number.isSafeInteger(payload.revision) || payload.revision < 0 || !/^[a-f0-9]{64}$/.test(payload.inputDigest || "") || !/^[a-f0-9]{64}$/.test(payload.effectDigest || "")) throw new BadRequestException("CONFIGURATION_CONFIRMATION_INVALID");
    if (payload.actorId !== actorId) throw new ForbiddenException("CONFIGURATION_CONFIRMATION_ACTOR_MISMATCH");
    if (!Number.isSafeInteger(payload.expiresAt) || payload.expiresAt <= Date.now()) throw new BadRequestException("CONFIGURATION_CONFIRMATION_EXPIRED");
    return payload;
}
