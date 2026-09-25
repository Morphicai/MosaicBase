import { JwtService } from "@nestjs/jwt";
import { ClientSessionService } from "../client-session.service";

describe("ClientSessionService", () => {
    function setup() {
        const rows: any[] = [];
        const user = { userId: "7", username: "u7", status: "active" } as any;
        const sessions: any = {
            create: jest.fn((input: any) => ({ ...input })),
            save: jest.fn(async (row: any) => { rows.push({ ...row }); return row; }),
            findOne: jest.fn(async ({ where }: any) => rows.find((row) => Object.entries(where).every(([key, value]) => row[key] === value)) || null),
            find: jest.fn(async ({ where }: any) => rows.filter((row) => Object.entries(where).every(([key, value]) => row[key] === value))),
            manager: { getRepository: () => ({ findOne: async () => user }) },
        };
        const realms: any = { findOne: jest.fn(async () => ({ realmId: "1", realmKey: "default-client", identityDomainId: "2", enabled: true })) };
        const bindings: any = { findOne: jest.fn(async () => ({ realmId: "1", connectionId: "3", enabled: true, isDefault: true })) };
        const domains: any = { findOne: jest.fn(async () => ({ identityDomainId: "2", enabled: true })) };
        const connection = { connectionId: "3", enabled: true };
        const connections: any = { findOne: jest.fn(async ({ where }: any) => where.enabled === true && !connection.enabled ? null : connection) };
        const state: any = { isSessionRevoked: jest.fn(async () => false), revokeSession: jest.fn(async () => undefined) };
        const config: any = { get: (key: string, fallback: unknown) => ({ CLIENT_USER_JWT_EXPIRES_IN: "2h", CLIENT_USER_REFRESH_EXPIRES_IN: "7d", CLIENT_SESSION_ISSUER: "test-auth" }[key] ?? fallback) };
        const service = new ClientSessionService(sessions, realms, bindings, domains, connections, new JwtService({ secret: "test-secret" }), config, state);
        return { service, rows, state, user, connection, bindings };
    }

    it("issues a realm/audience/sid session and rejects it after revocation", async () => {
        const { service, rows, state, user } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        const payload = new JwtService({ secret: "test-secret" }).verify(tokens.accessToken, { issuer: "test-auth", audience: "client" });

        expect(payload.sid).toBe(tokens.sessionId);
        expect(payload.realm).toBe("default-client");
        expect(rows[0].status).toBe("active");
        expect((await service.verify(tokens.sessionId, "7", "default-client", "client"))?.user.userId).toBe("7");

        await service.revoke(tokens.sessionId);
        expect(rows[0].status).toBe("revoked");
        expect(state.revokeSession).toHaveBeenCalled();
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).toBeNull();
    });

    it("rejects a valid signature as soon as its Connection is disabled", async () => {
        const { service, user, connection } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).not.toBeNull();
        connection.enabled = false;
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).toBeNull();
    });

    it("caps external-provider sessions by the provider expiry", async () => {
        const { service, user } = setup();
        const tokens = await service.issueFor(user, { realmId: "1", realmKey: "default-client", identityDomainId: "2", enabled: true } as any, "3", "supabase-jwks", new Date(Date.now() + 20_000));
        const payload = new JwtService({ secret: "test-secret" }).verify(tokens.accessToken, { issuer: "test-auth", audience: "client" });
        expect((payload.exp as number) - (payload.iat as number)).toBeLessThanOrEqual(20);
    });

    it("rejects refresh-token rotation after the original session was revoked", async () => {
        const { service, user } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        expect(await service.rotateRefreshToken(tokens.refreshToken)).not.toBeNull();
        // The first rotation revokes the old sid; replaying the stolen refresh token must fail.
        expect(await service.rotateRefreshToken(tokens.refreshToken)).toBeNull();
    });

    it("accepts an old Realm key but emits the canonical Realm claim", async () => {
        const { service, user } = setup();
        const tokens = await service.issue(user, "local-password", "legacy-client");
        const payload = new JwtService({ secret: "test-secret" }).verify(tokens.accessToken, { issuer: "test-auth", audience: "client" });
        expect(payload.realm).toBe("default-client");
        expect(await service.verify(tokens.sessionId, "7", "legacy-client", "client")).not.toBeNull();
    });

    it("issues local-password sessions only through the explicitly bound username-password Connection", async () => {
        const { service, user, connection, bindings } = setup();
        await expect(service.issueForConnectionKey(user, "local-password", "default-client", "username-password")).resolves.toMatchObject({ sessionId: expect.any(String) });
        expect((service as any).connections.findOne).toHaveBeenCalledWith({ where: { connectionKey: "username-password", enabled: true } });
        connection.enabled = false;
        await expect(service.issueForConnectionKey(user, "local-password", "default-client", "username-password")).rejects.toThrow("用户名密码登录未启用");
        expect(bindings.findOne).toHaveBeenCalled();
    });
});
