import { AuthSecretCipher, isSecretPayload, readAuthSecretEncryptionKey } from "../auth-secret-cipher";

describe("AuthSecretCipher", () => {
    const encodedKey = Buffer.alloc(32, 7).toString("base64");

    it("encrypts Provider payload with a unique IV and decrypts only with the server key", () => {
        const cipher = new AuthSecretCipher(readAuthSecretEncryptionKey(encodedKey));
        const payload = { clientSecret: "never-log-this", apiKey: "another-secret" };
        const first = cipher.encrypt(payload);
        const second = cipher.encrypt(payload);

        expect(first.encryptedPayload).not.toContain(payload.clientSecret);
        expect(second.encryptedPayload).not.toContain(payload.clientSecret);
        expect(first.iv).not.toBe(second.iv);
        expect(cipher.decrypt(first)).toEqual(payload);
    });

    it("rejects missing or incorrectly sized server keys instead of falling back to a default", () => {
        expect(() => readAuthSecretEncryptionKey(undefined)).toThrow("AUTH_SECRET_ENCRYPTION_KEY");
        expect(() => readAuthSecretEncryptionKey(Buffer.alloc(16).toString("base64"))).toThrow("32-byte");
    });

    it("only accepts non-empty string maps as credential payload", () => {
        expect(isSecretPayload({ clientSecret: "x" })).toBe(true);
        expect(isSecretPayload({ clientSecret: "" })).toBe(false);
        expect(isSecretPayload({ "not-safe-key!": "x" })).toBe(false);
        expect(isSecretPayload({ nested: { secret: "x" } })).toBe(false);
    });
});
