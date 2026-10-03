import * as bcrypt from "bcrypt";
import { LOCAL_PASSWORD_SECURITY_BASELINE } from "@optimus/auth-provider-contract";
import { AuthAccountIdentifierKind } from "../../entities/auth-account-identifier.types";
import { LocalPasswordIdentityStore, localIssuer, localSubject } from "../local-password-identity.store";
import { lookupDigestV1, normalizeIdentifier } from "../../account-identifier-value";
import { LocalPasswordDriver } from "../local-password.provider";

const userId = "cf8f288a-a2be-42a9-b722-dbd4e05b5888";

const policy = {
    version: 1 as const,
    loginIdentifiers: ["username", "email"] as const,
    registrationEnabled: true,
    password: { minimumLength: LOCAL_PASSWORD_SECURITY_BASELINE.minimumPasswordLength, maximumLength: LOCAL_PASSWORD_SECURITY_BASELINE.maximumPasswordLength },
    recoveryEnabled: false,
    requireVerifiedIdentifier: false,
};

function transaction(context: Record<string, unknown> = { identityDomainId: "domain-1" }) {
    return { transactionId: "tx-1", realmKey: "default-client", connectionId: "connection-1", driverKey: "local-password", createdAt: new Date(), expiresAt: new Date(Date.now() + 60_000), context };
}

describe("LocalPasswordDriver", () => {
    it("returns only a public credential request descriptor", async () => {
        const verify = jest.fn();
        const driver = new LocalPasswordDriver({ verify } as unknown as LocalPasswordIdentityStore);
        const result = await driver.begin({ connectionId: "connection-1", connectionKey: "username-password", driverKey: "local-password", publicConfig: policy }, transaction());
        expect(result).toMatchObject({ kind: "credential-request", credentialRequest: { providerKind: "username-password", identifierKinds: ["username"] } });
        expect(JSON.stringify(result)).not.toMatch(/secret|hash|rateLimit|passwordValue/i);
        expect(verify).not.toHaveBeenCalled();
    });

    it("completes through the Auth-owned identity store and never emits a platform token", async () => {
        const verify = jest.fn(async () => ({ connectionId: "connection-1", issuer: "optimus://local/default-client-users", subject: `client-user:${userId}`, userId }));
        const driver = new LocalPasswordDriver({ verify } as unknown as LocalPasswordIdentityStore);
        const result = await driver.complete(
            { connectionId: "connection-1", connectionKey: "username-password", driverKey: "local-password", publicConfig: policy },
            transaction(),
            { identifier: "user@example.com", password: "not-recorded" },
        );
        expect(verify).toHaveBeenCalledWith(expect.objectContaining({ connectionId: "connection-1" }), "domain-1", "default-client", undefined, expect.anything(), expect.anything());
        expect(result).toMatchObject({ connectionId: "connection-1", issuer: "optimus://local/default-client-users", subject: `client-user:${userId}`, evidence: { protocol: "local-password" } });
        expect(JSON.stringify(result)).not.toContain("not-recorded");
        expect(result).not.toHaveProperty("password");
    });

    it("rejects a transaction without a server-owned identity domain", async () => {
        const driver = new LocalPasswordDriver({ verify: jest.fn() } as unknown as LocalPasswordIdentityStore);
        await expect(driver.complete(
            { connectionId: "connection-1", connectionKey: "username-password", driverKey: "local-password", publicConfig: policy },
            transaction({}),
            { identifier: "user@example.com", password: "not-recorded" },
        )).rejects.toThrow("identity domain");
    });
});

describe("LocalPasswordIdentityStore", () => {
    it("uses a verified domain alias and upgrades bcrypt only after the selected Connection succeeds", async () => {
        const lookupKey = Buffer.alloc(32, 7);
        const normalized = normalizeIdentifier("email", "User@example.com");
        const identifier: any = {
            identityDomainId: "domain-1",
            userId,
            identifierKind: AuthAccountIdentifierKind.EMAIL,
            lookupDigest: lookupDigestV1(lookupKey, "email", normalized),
            lookupKeyVersion: 1,
            verifiedAt: new Date("2026-09-29T00:00:00.000Z"),
        };
        const credential: any = {
            externalIdentityId: "identity-1",
            passwordHash: await bcrypt.hash("correct-password", 10),
            hashVersion: 0,
            passwordChangedAt: new Date(0),
        };
        const identifiers: any = { findOne: jest.fn(async ({ where }: any) => where.lookupDigest === identifier.lookupDigest ? identifier : null) };
        const credentials: any = { findOne: jest.fn(async () => credential), save: jest.fn(async (row: any) => row) };
        const identities: any = { findOne: jest.fn(async ({ where }: any) => where.connectionId === "connection-1" ? { externalIdentityId: "identity-1" } : null) };
        const domains: any = { findOne: jest.fn(async () => ({ identityDomainId: "domain-1", domainKey: "default-client-users", enabled: true })) };
        const state: any = { incrementRateLimit: jest.fn(async () => 1) };
        const config: any = { get: jest.fn((key: string, fallback?: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? lookupKey.toString("base64") : fallback) };
        const store = new LocalPasswordIdentityStore(identifiers, credentials, identities, domains, state, config);

        await expect(store.verify({ connectionId: "connection-1" }, "domain-1", "default-client", "127.0.0.1", policy as any, { identifier: "User@example.com", password: "correct-password" })).resolves.toEqual({
            connectionId: "connection-1",
            issuer: localIssuer("default-client-users"),
            subject: localSubject(userId),
            userId,
        });
        expect(identifiers.findOne).toHaveBeenCalledWith({ where: expect.not.objectContaining({ connectionId: expect.anything() }) });
        await expect(store.verify({ connectionId: "connection-2" }, "domain-1", "default-client", "127.0.0.1", policy as any, { identifier: "User@example.com", password: "correct-password" })).rejects.toThrow("用户名或密码错误");
        expect(credential.hashVersion).toBe(1);
        expect(credentials.save).toHaveBeenCalledWith(credential);
    });

    it("fails closed with the same error for rate limiting and an unknown identifier", async () => {
        const config: any = { get: jest.fn((key: string, fallback?: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 9).toString("base64") : fallback) };
        const unknown = new LocalPasswordIdentityStore(
            { findOne: jest.fn(async () => null) } as any,
            {} as any,
            {} as any,
            {} as any,
            { incrementRateLimit: jest.fn(async () => 1) } as any,
            config,
        );
        const limited = new LocalPasswordIdentityStore(
            { findOne: jest.fn() } as any,
            {} as any,
            {} as any,
            {} as any,
            { incrementRateLimit: jest.fn(async () => 11) } as any,
            config,
        );
        const input = { identifier: "missing@example.com", password: "correct-password" };
        await expect(unknown.verify({ connectionId: "connection-1" }, "domain-1", "default-client", "127.0.0.1", policy as any, input)).rejects.toThrow("用户名或密码错误");
        await expect(limited.verify({ connectionId: "connection-1" }, "domain-1", "default-client", "127.0.0.1", policy as any, input)).rejects.toThrow("用户名或密码错误");
    });
});
