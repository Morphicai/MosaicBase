import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import { InternalServerErrorException } from "@nestjs/common";

export interface EncryptedAuthSecret {
    encryptedPayload: string;
    iv: string;
    authTag: string;
}

/**
 * Provider Secret 专用 cipher。刻意不用 @mosaic-base/common 的 CryptoUtil：后者的
 * 密钥可被前端使用且存在默认值，适合历史密码传输，绝不能升级为服务器 Secret Store。
 */
export class AuthSecretCipher {
    constructor(private readonly key: Buffer) {
        if (key.length !== 32) throw new Error("AUTH_SECRET_ENCRYPTION_KEY must decode to 32 bytes");
    }

    encrypt(payload: Record<string, string>): EncryptedAuthSecret {
        const iv = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.key, iv);
        const encryptedPayload = Buffer.concat([
            cipher.update(JSON.stringify(payload), "utf8"),
            cipher.final(),
        ]).toString("base64");
        return {
            encryptedPayload,
            iv: iv.toString("base64"),
            authTag: cipher.getAuthTag().toString("base64"),
        };
    }

    decrypt(secret: EncryptedAuthSecret): Record<string, string> {
        const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(secret.iv, "base64"));
        decipher.setAuthTag(Buffer.from(secret.authTag, "base64"));
        const plaintext = Buffer.concat([
            decipher.update(Buffer.from(secret.encryptedPayload, "base64")),
            decipher.final(),
        ]).toString("utf8");
        const value = JSON.parse(plaintext);
        if (!isSecretPayload(value)) throw new Error("credential payload is not a string map");
        return value;
    }
}

export function readAuthSecretEncryptionKey(encoded: string | undefined): Buffer {
    if (!encoded) {
        throw new InternalServerErrorException("AUTH_SECRET_ENCRYPTION_KEY is required for Auth credential operations");
    }
    const key = Buffer.from(encoded, "base64");
    if (key.length !== 32) {
        throw new InternalServerErrorException("AUTH_SECRET_ENCRYPTION_KEY must be a base64-encoded 32-byte key");
    }
    return key;
}

export function isSecretPayload(value: unknown): value is Record<string, string> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length > 0 && entries.every(([key, item]) => /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key) && typeof item === "string" && item.length > 0);
}
