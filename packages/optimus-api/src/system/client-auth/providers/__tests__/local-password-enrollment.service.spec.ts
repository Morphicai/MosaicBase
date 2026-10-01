import { LocalPasswordEnrollmentService } from "../local-password-enrollment.service";
import { AuthConnectionEntity } from "../../entities/auth-connection.entity";
import { AuthExternalIdentityEntity } from "../../entities/auth-external-identity.entity";
import { AuthLocalCredentialEntity } from "../../entities/auth-local-credential.entity";
import { AuthAccountIdentifierEntity } from "../../entities/auth-account-identifier.entity";
import { AuthIdentifierAuditEntity } from "../../entities/auth-identifier-audit.entity";
import { ClientUserEntity } from "../../../../business/client-user/entities/client-user.entity";

const userId = "2ba871a8-adc2-4f03-9648-81148dd984cb";

const policy = {
    version: 1,
    loginIdentifiers: ["username", "email"],
    registrationEnabled: true,
    password: { minimumLength: 8, maximumLength: 128 },
    recoveryEnabled: false,
    requireVerifiedIdentifier: false,
};

function setup(existingIdentifier = false) {
    const writes: Record<string, any[]> = { users: [], identities: [], identifiers: [], credentials: [], audits: [] };
    const repo = (target: keyof typeof writes, id?: string) => ({
        create: (input: any) => input,
        save: async (input: any) => {
            const value = { ...input, ...(id ? { [id]: id === "userId" ? userId : String(writes[target].length + 1) } : {}) };
            writes[target].push(value);
            return value;
        },
    });
    const identifierRepo: any = {
        ...repo("identifiers", "accountIdentifierId"),
        findOne: jest.fn(async () => existingIdentifier ? { accountIdentifierId: "existing" } : null),
    };
    const repositories = new Map<any, any>([
        [ClientUserEntity, repo("users", "userId")],
        [AuthExternalIdentityEntity, repo("identities", "externalIdentityId")],
        [AuthAccountIdentifierEntity, identifierRepo],
        [AuthIdentifierAuditEntity, repo("audits", "identifierAuditId")],
        [AuthLocalCredentialEntity, repo("credentials", "localCredentialId")],
    ]);
    const manager: any = { getRepository: (entity: any) => repositories.get(entity) };
    const users: any = { manager: { transaction: async (fn: any) => fn(manager) } };
    const connections: any = { findOne: jest.fn(async () => ({ connectionId: "connection-1", connectionKey: "username-password", driverKey: "local-password", enabled: true, archivedAt: null, resourceKind: "standard", publicConfig: policy })) };
    const realms: any = { findOne: jest.fn(async () => ({ realmId: "realm-1", realmKey: "default-client", identityDomainId: "domain-1", enabled: true })) };
    const bindings: any = { findOne: jest.fn(async () => ({ realmId: "realm-1", connectionId: "connection-1", enabled: true })) };
    const domains: any = { findOne: jest.fn(async () => ({ identityDomainId: "domain-1", domainKey: "default-client-users", enabled: true })) };
    const sessions: any = { issueFor: jest.fn(async () => ({ accessToken: "platform-access", refreshToken: "platform-refresh", expiresIn: 60, sessionId: "sid-1" })) };
    const config: any = { get: jest.fn((key: string, fallback?: string) => key === "AUTH_IDENTIFIER_LOOKUP_KEY" ? Buffer.alloc(32, 3).toString("base64") : fallback) };
    const service = new LocalPasswordEnrollmentService(connections, realms, bindings, domains, {} as any, identifierRepo, {} as any, users, sessions, config);
    return { service, writes, sessions, users };
}

describe("LocalPasswordEnrollmentService", () => {
    it("atomically creates a username alias and local password credential", async () => {
        const { service, writes, sessions } = setup();
        const result = await service.enroll("default-client", "username-password", {
            username: "New_User",
            password: "secure-password",
        });
        expect(result.user).toMatchObject({ userId, username: null, email: null, phone: null, passwordHash: null, nickname: "New_User", registerSource: "local-password" });
        expect(writes.identities).toHaveLength(1);
        expect(writes.identities[0]).toMatchObject({ issuer: "optimus://local/default-client-users", subject: `client-user:${userId}`, userId });
        expect(writes.identifiers).toHaveLength(1);
        expect(writes.identifiers[0]).toMatchObject({ identifierKind: "username", proofMethod: "local-username-enrollment", userId });
        expect(writes.credentials).toHaveLength(1);
        expect(writes.credentials[0].passwordHash).not.toBe("secure-password");
        expect(sessions.issueFor).toHaveBeenCalledWith(expect.objectContaining({ userId }), expect.anything(), "connection-1", "local-password");
    });

    it("rejects a duplicate identifier before creating any Auth or business-user record", async () => {
        const { service, writes } = setup(true);
        await expect(service.enroll("default-client", "username-password", { username: "taken", password: "secure-password" })).rejects.toThrow("注册信息不可用");
        expect(writes.users).toHaveLength(0);
        expect(writes.identities).toHaveLength(0);
        expect(writes.credentials).toHaveLength(0);
    });

    it("does not enable email or phone login before a verification channel exists", async () => {
        const { service, writes, sessions } = setup();
        await expect(service.enroll("default-client", "username-password", { email: "new@example.com", password: "secure-password" })).rejects.toThrow("需先完成验证");
        expect(writes.users).toHaveLength(0);
        expect(writes.identifiers).toHaveLength(0);
        expect(sessions.issueFor).not.toHaveBeenCalled();
    });
});
