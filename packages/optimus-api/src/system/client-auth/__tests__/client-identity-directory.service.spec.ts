import { ClientIdentityDirectoryService, VerifiedClientIdentity } from "../client-identity-directory.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthCanonicalIdentityEntity } from "../entities/auth-canonical-identity.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { AuthAccountIdentifierEntity } from "../entities/auth-account-identifier.entity";
import { AuthLocalCredentialEntity } from "../entities/auth-local-credential.entity";
import { AuthIdentifierAuditEntity } from "../entities/auth-identifier-audit.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";

describe("ClientIdentityDirectoryService", () => {
    function setup() {
        const users: any[] = [];
        const identities: any[] = [];
        const canonicalIdentities: any[] = [];
        const accountIdentifiers: any[] = [];
        const domains = [{ identityDomainId: "1", enabled: true, linkPolicy: { version: 1, trustedEmailSources: ["google-id-token"], autoLinkEmailSources: [], unverifiedEmailAction: "independent" } }];
        const connections = [{ connectionId: "1", enabled: true, driverKey: "generic-oidc", methodKind: "google" }, { connectionId: "2", enabled: true, driverKey: "generic-oidc", methodKind: "google" }];
        const repository = (entity: any): any => {
            if (entity === AuthAccountIdentifierEntity) return {
                findOne: async ({ where, relations }: any) => {
                    const row = accountIdentifiers.find((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value)));
                    return row && relations ? { ...row, user: users.find((user) => String(user.userId) === String(row.userId)) } : row || null;
                },
                create: (input: any) => ({ ...input }),
                save: async (row: any) => { accountIdentifiers.push({ ...row, accountIdentifierId: String(accountIdentifiers.length + 1) }); return row; },
            };
            if (entity === AuthLocalCredentialEntity) return { findOne: async () => null };
            if (entity === AuthIdentifierAuditEntity) return { create: (input: any) => ({ ...input }), save: async (row: any) => row };
            if (entity === AuthExternalIdentityEntity) return {
                findOne: async ({ where }: any) => {
                    const row = identities.find((item) => Object.entries(where).every(([key, value]) => item[key] === value));
                    return row ? { ...row, user: users.find((user) => user.userId === row.userId) } : null;
                },
                create: (input: any) => ({ ...input }),
                find: async ({ where }: any) => identities.filter((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value))),
                save: async (row: any) => {
                    const index = identities.findIndex((item) => item.externalIdentityId === row.externalIdentityId || (
                        item.identityDomainId === row.identityDomainId && item.connectionId === row.connectionId && item.issuer === row.issuer && item.subject === row.subject
                    ));
                    const saved = { ...row, externalIdentityId: row.externalIdentityId || String(identities.length + 1) };
                    if (index >= 0) identities[index] = saved;
                    else identities.push(saved);
                    return saved;
                },
            };
            if (entity === AuthCanonicalIdentityEntity) return {
                findOne: async ({ where, relations }: any) => {
                    const row = canonicalIdentities.find((item) => Object.entries(where).every(([key, value]) => String(item[key]) === String(value)));
                    return row && relations ? { ...row, user: users.find((user) => String(user.userId) === String(row.userId)) } : row || null;
                },
                create: (input: any) => ({ ...input }),
                save: async (row: any) => {
                    const saved = { ...row, canonicalIdentityId: String(canonicalIdentities.length + 1) };
                    canonicalIdentities.push(saved);
                    return saved;
                },
            };
            if (entity === ClientUserEntity) return {
                findOne: async ({ where }: any) => users.find((user) => Object.entries(where).every(([key, value]) => user[key] === value)) || null,
                create: (input: any) => ({ ...input }),
                save: async (row: any) => {
                    const saved = { ...row, userId: row.userId || String(users.length + 1) };
                    users.push(saved);
                    return saved;
                },
            };
            if (entity === AuthIdentityDomainEntity) return { findOne: async ({ where }: any) => domains.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null };
            if (entity === AuthConnectionEntity) return { findOne: async ({ where }: any) => connections.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null };
            throw new Error("unexpected repository");
        };
        const manager: any = { getRepository: repository, transaction: async (fn: any) => fn(manager) };
        const config: any = { get: (key: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 7).toString("base64") : undefined };
        const service = new ClientIdentityDirectoryService({ manager } as any, {} as any, {} as any, {} as any, config, { verify: async () => true } as any);
        return { service, users, identities, canonicalIdentities, accountIdentifiers, domains, connections };
    }

    const identity = (subject: string, email = "same@example.com", connectionId = "1"): VerifiedClientIdentity => ({
        identityDomainId: "1",
        connectionId,
        issuer: "https://issuer.example",
        subject,
        authenticatedAt: new Date("2026-09-23T00:00:00.000Z"),
        registerSource: "external:test",
        profile: { email, nickname: "display" },
    });

    it("does not auto-merge two verified identities that share an email", async () => {
        const { service, users, identities } = setup();
        const first = await service.resolveOrCreate(identity("subject-a"));
        const second = await service.resolveOrCreate(identity("subject-b"));

        expect(first.userId).not.toBe(second.userId);
        expect(users).toHaveLength(2);
        expect(users.every((user) => user.email === null && user.phone === null)).toBe(true);
        expect(identities).toHaveLength(2);
        expect(identities.every((row) => row.profileSnapshot.email === "same@example.com")).toBe(true);
    });

    it("initializes only display fields for a first external identity", async () => {
        const { service } = setup();
        const user = await service.resolveOrCreate({
            ...identity("subject-profile"),
            profile: { email: "profile@example.com", emailVerified: true, displayName: "Provider Name", avatar: "https://avatar.example/u.png", username: "provider-handle" },
        });
        expect(user).toMatchObject({
            nickname: "Provider Name",
            avatar: "https://avatar.example/u.png",
            username: null,
            email: null,
            phone: null,
        });
    });

    it("does not allow a verified identity bound to one user to be linked to another", async () => {
        const { service } = setup();
        const first = await service.resolveOrCreate(identity("subject-a"));
        const second = await service.resolveOrCreate(identity("subject-b", "other@example.com"));

        await expect(service.linkVerifiedIdentity(second.userId, identity("subject-a"))).rejects.toThrow("already bound");
        await expect(service.linkVerifiedIdentity(first.userId, identity("subject-b", "other@example.com"))).rejects.toThrow("already bound");
    });

    it("keeps app-scoped openid identities separate across WeChat Connections", async () => {
        const { service, users } = setup();
        const first = await service.resolveOrCreate(identity("same-openid", "", "1"));
        const second = await service.resolveOrCreate(identity("same-openid", "", "2"));
        expect(first.userId).not.toBe(second.userId);
        expect(users).toHaveLength(2);
    });

    it("returns the same account for a returning external subject after its email changes", async () => {
        const { service, users } = setup();
        const first = await service.resolveOrCreate(identity("stable-subject", "old@example.com"));
        const second = await service.resolveOrCreate(identity("stable-subject", "new@example.com"));
        expect(second.userId).toBe(first.userId);
        expect(users).toHaveLength(1);
    });

    it("binds two reviewed paths with the same original Google subject to one user", async () => {
        const { service, users, identities, canonicalIdentities } = setup();
        const proof = { issuer: "https://accounts.google.com", subject: "google-sub-42", proof: "google-id-token" as const };
        const first = await service.resolveOrCreate({ ...identity("google-sub-42", "old@example.com", "1"), canonicalIdentity: proof });
        const second = await service.resolveOrCreate({ ...identity("different-upstream-sub", "new@example.com", "2"), canonicalIdentity: proof });
        expect(second.userId).toBe(first.userId);
        expect(users).toHaveLength(1);
        expect(identities).toHaveLength(2);
        expect(canonicalIdentities).toHaveLength(1);
    });

    it("rejects an attempt to attach another user's canonical Google subject", async () => {
        const { service } = setup();
        const proof = { issuer: "https://accounts.google.com", subject: "google-sub-42", proof: "google-id-token" as const };
        await service.resolveOrCreate({ ...identity("google-sub-42"), canonicalIdentity: proof });
        const other = await service.resolveOrCreate(identity("other-subject", "other@example.com", "2"));
        await expect(service.linkVerifiedIdentity(other.userId, { ...identity("new-subject", "other@example.com", "2"), canonicalIdentity: proof }))
            .rejects.toThrow("Canonical identity is bound to another client user");
    });
});
