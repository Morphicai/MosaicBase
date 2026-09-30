import { BadRequestException, InternalServerErrorException, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from "crypto";

export type AccountIdentifierKind = "username" | "email" | "phone";

export function readAccountIdentifierLookupKey(config: ConfigService): Buffer {
    const supplied = config.get<string>("AUTH_IDENTIFIER_LOOKUP_KEY") || process.env.AUTH_IDENTIFIER_LOOKUP_KEY;
    if (supplied) {
        const value = Buffer.from(supplied, "base64");
        if (value.length === 32) return value;
        throw new InternalServerErrorException("AUTH_IDENTIFIER_LOOKUP_KEY must be a base64-encoded 32-byte key");
    }
    if (config.get<string>("NODE_ENV") === "production" || process.env.NODE_ENV === "production") {
        throw new InternalServerErrorException("AUTH_IDENTIFIER_LOOKUP_KEY is required for account identifiers in production");
    }
    return createHash("sha256").update(`optimus-dev-local-identifier:${config.get<string>("CLIENT_USER_JWT_SECRET", "default-client-jwt-secret")}`).digest();
}

export function normalizeIdentifier(kind: AccountIdentifierKind, input: string): string {
    const value = input.trim();
    if (!value) throw invalidIdentifier();
    if (kind === "email") {
        const email = value.toLowerCase();
        if (email.length > 191 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalidIdentifier();
        return email;
    }
    if (kind === "phone") {
        const phone = value.replace(/[\s()\-]/g, "");
        if (!/^\+[1-9][0-9]{6,14}$/.test(phone)) throw invalidIdentifier();
        return phone;
    }
    const username = value.toLowerCase();
    if (username.length < 3 || username.length > 50 || !/^[a-z0-9_]+$/.test(username)) throw invalidIdentifier();
    return username;
}

export function lookupDigestV1(key: Buffer, kind: AccountIdentifierKind, normalized: string): string {
    // Preserve the existing digest domain: migrated aliases must remain findable.
    return createHmac("sha256", key).update(`optimus-local-identifier-v1:${kind}:${normalized}`).digest("hex");
}

export function encryptIdentifierValue(lookupKey: Buffer, value: string): string {
    const encryptionKey = createHmac("sha256", lookupKey).update("identifier-display-encryption-v1").digest();
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", encryptionKey, iv);
    const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
    return `v1:${iv.toString("base64url")}:${cipher.getAuthTag().toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptIdentifierValue(lookupKey: Buffer, encryptedValue: string): string {
    const parts = encryptedValue.split(":");
    if (parts.length !== 4 || parts[0] !== "v1") throw new BadRequestException("Stored identifier value is unavailable");
    try {
        const iv = Buffer.from(parts[1], "base64url");
        const tag = Buffer.from(parts[2], "base64url");
        const ciphertext = Buffer.from(parts[3], "base64url");
        if (iv.length !== 12 || tag.length !== 16) throw new Error("Invalid identifier ciphertext");
        const encryptionKey = createHmac("sha256", lookupKey).update("identifier-display-encryption-v1").digest();
        const decipher = createDecipheriv("aes-256-gcm", encryptionKey, iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    } catch {
        throw new BadRequestException("Stored identifier value is unavailable");
    }
}

function invalidIdentifier(): UnauthorizedException {
    return new UnauthorizedException("用户名或密码错误");
}
