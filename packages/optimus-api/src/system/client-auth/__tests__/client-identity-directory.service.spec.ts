import { ClientIdentityDirectoryService, VerifiedClientIdentity } from "../client-identity-directory.service";
import { AuthConnectionEntity } from "../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../entities/auth-external-identity.entity";
import { AuthIdentityDomainEntity } from "../entities/auth-identity-domain.entity";
import { ClientUserEntity } from "../../../business/client-user/entities/client-user.entity";

describe("ClientIdentityDirectoryService", () => {
    function setup() {
        const users: any[] = [];
        const identities: any[] = [];
        const domains = [{ identityDomainId: "1", enabled: true }];
        const connections = [{ connectionId: "1", enabled: true }, { connectionId: "2", enabled: true }];
        const repository = (entity: any): any => {
            if (entity === AuthExternalIdentityEntity) return {
                findOne: async ({ where }: any) => {
                    const row = identities.find((item) => Object.entries(where).every(([key, value]) => item[key] === value));
                    return row ? { ...row, user: users.find((user) => user.userId === row.userId) } : null;
                },
                create: (input: any) => ({ ...input }),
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
        const service = new ClientIdentityDirectoryService({ manager } as any, {} as any, {} as any, {} as any);
        return { service, users, identities };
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
});
