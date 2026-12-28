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
        const realm = { realmId: "1", realmKey: "default-client", identityDomainId: "2", enabled: true };
        const domain = { identityDomainId: "2", domainKey: "default-client-users", enabled: true };
        const binding = { sessionVersion: 1, realmId: "1", connectionId: "3", enabled: true, isDefault: true };
        const realms: any = { findOne: jest.fn(async ({ where }: any) => where.realmKey === "default-client" && realm.enabled ? realm : null) };
        const bindings: any = { findOne: jest.fn(async ({ where }: any) => where.enabled === true && !binding.enabled ? null : binding) };
        const domains: any = { findOne: jest.fn(async ({ where }: any) => where.enabled && !domain.enabled ? null : domain) };
        const connection = { sessionVersion: 1, connectionId: "3", enabled: true };
        const connections: any = { findOne: jest.fn(async ({ where }: any) => where.enabled === true && !connection.enabled ? null : connection) };
        const state: any = { isSessionRevoked: jest.fn(async () => false), revokeSession: jest.fn(async () => undefined) };
        const config: any = { get: (key: string, fallback: unknown) => ({ CLIENT_USER_JWT_EXPIRES_IN: "2h", CLIENT_USER_REFRESH_EXPIRES_IN: "7d", CLIENT_SESSION_ISSUER: "test-auth" }[key] ?? fallback) };
        const service = new ClientSessionService(sessions, realms, bindings, domains, connections, new JwtService({ secret: "test-secret" }), config, state, { verify: async () => true } as any);
        return { service, rows, state, user, connection, bindings, binding, domain, realm };
    }

    it("issues a realm/audience/sid session and rejects it after revocation", async () => {
        const { service, rows, state, user } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        const payload = new JwtService({ secret: "test-secret" }).verify(tokens.accessToken, { issuer: "test-auth", audience: "client" });

        expect(payload.sid).toBe(tokens.sessionId);
        expect(payload.realm).toBe("default-client");
        expect(rows[0].status).toBe("active");
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).toMatchObject({
            user: { userId: "7" }, realm: "default-client", identityDomainKey: "default-client-users",
            authMethod: "local-password", authStrength: 1,
        });

        await service.revoke(tokens.sessionId);
        expect(rows[0].status).toBe("revoked");
        expect(state.revokeSession).toHaveBeenCalled();
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).toBeNull();
    });

    it("does not restore a center when logout races with primary SID rotation", async () => {
        const { service, user, state } = setup();
        jest.spyOn(service, "siteLoginEnabled").mockReturnValue(true);
        const values = new Map<string, unknown>();
        const revoked = new Set<string>();
        state.getTransaction = async (key: string) => values.get(key);
        state.claimTransaction = async () => true;
        state.isSessionRevoked = async (id: string) => revoked.has(id);
        state.revokeSession = async (id: string) => { revoked.add(id); };
        state.updateTransaction = async (key: string, value: unknown) => { values.set(key, value); };
        const first = await service.issue(user);
        const center = first.centerId!;
        const normal = state.updateTransaction;
        state.updateTransaction = async (key: string, value: unknown) => {
            if (key === "center:" + center) await service.revokeCenter(center);
            await normal(key, value);
        };
        expect(await service.rotateRefreshToken(first.refreshToken)).toBeNull();
        expect(await service.centerSession(center)).toBeNull();
        expect(revoked.has("center:" + center)).toBe(true);
    });

    it("separates invalid or revoked Cookies from a session store outage", async () => {
        const { service, user, state } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        expect((await service.verifyAccessToken(tokens.accessToken))?.user.userId).toBe("7");
        expect(await service.verifyAccessToken("invalid")).toBeNull();
        await service.revokeRefreshToken(tokens.refreshToken);
        expect(await service.verifyAccessToken(tokens.accessToken)).toBeNull();
        const next = await service.issue(user, "local-password", "default-client");
        state.isSessionRevoked.mockRejectedValueOnce(new Error("cache unavailable"));
        await expect(service.verifyAccessToken(next.accessToken)).rejects.toThrow("cache unavailable");
    });

    it("rejects a valid signature as soon as its Connection is disabled", async () => {
        const { service, user, connection } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).not.toBeNull();
        connection.enabled = false;
        connection.sessionVersion++;
        expect(await service.verify(tokens.sessionId, "7", "default-client", "client")).toBeNull();
    });

    it("rejects a session when its Domain, Realm assignment or binding is no longer valid", async () => {
        const { service, user, domain, realm, binding } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        domain.enabled = false;
        expect(await service.verifyAccessToken(tokens.accessToken)).toBeNull();
        domain.enabled = true;
        realm.identityDomainId = "99";
        expect(await service.verifyAccessToken(tokens.accessToken)).toBeNull();
        realm.identityDomainId = "2";
        binding.enabled = false;
        binding.sessionVersion++;
        expect(await service.verifyAccessToken(tokens.accessToken)).toBeNull();
    });

    it("revokes only sessions of the disabled Realm-Connection binding", async () => {
        const { service, user, rows } = setup();
        await service.issueFor(user, { realmId: "1", realmKey: "default-client", identityDomainId: "2" } as any, "3", "generic-oidc");
        await service.issueFor(user, { realmId: "other", realmKey: "another", identityDomainId: "2" } as any, "3", "generic-oidc");
        await service.revokeByRealmConnection("1", "3");
        expect(rows.slice(0, 2).map((row) => row.status)).toEqual(["revoked", "active"]);
    });

    it("caps external-provider sessions by the provider expiry", async () => {
        const { service, user } = setup();
        const tokens = await service.issueFor(user, { realmId: "1", realmKey: "default-client", identityDomainId: "2", enabled: true } as any, "3", "supabase-jwks", new Date(Date.now() + 20_000));
        const payload = new JwtService({ secret: "test-secret" }).verify(tokens.accessToken, { issuer: "test-auth", audience: "client" });
        expect((payload.exp as number) - (payload.iat as number)).toBeLessThanOrEqual(20);
    });

    it("rejects refresh-token rotation after the original session was revoked", async () => {
        const { service, user, rows } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        const oldAuthentication = new Date(Date.now() - 60 * 60 * 1000);
        rows[0].authenticatedAt = oldAuthentication;
        const rotated = await service.rotateRefreshToken(tokens.refreshToken);
        expect(rotated).not.toBeNull();
        expect((await service.verifyAccessToken(rotated!.accessToken))?.authenticatedAt).toEqual(oldAuthentication);
        // The first rotation revokes the old sid; replaying the stolen refresh token must fail.
        expect(await service.rotateRefreshToken(tokens.refreshToken)).toBeNull();
    });

    it("rejects an obsolete Realm key rather than issuing an aliased session", async () => {
        const { service, user } = setup();
        await expect(service.issue(user, "local-password", "legacy-client")).rejects.toThrow("Auth realm unavailable");
        const tokens = await service.issue(user, "local-password", "default-client");
        expect(await service.verify(tokens.sessionId, "7", "legacy-client", "client")).toBeNull();
    });

    it("issues local-password sessions only through the explicitly bound username-password Connection", async () => {
        const { service, user, connection, bindings } = setup();
        await expect(service.issueForConnectionKey(user, "local-password", "default-client", "username-password")).resolves.toMatchObject({ sessionId: expect.any(String) });
        expect((service as any).connections.findOne).toHaveBeenCalledWith({ where: { connectionKey: "username-password", enabled: true } });
        connection.enabled = false;
        await expect(service.issueForConnectionKey(user, "local-password", "default-client", "username-password")).rejects.toThrow("用户名密码登录未启用");
        expect(bindings.findOne).toHaveBeenCalled();
    });
    it("keeps an existing session and refresh usable while new login is paused", async () => {
        const { service, user, connection, binding } = setup();
        const tokens = await service.issue(user, "local-password", "default-client");
        connection.enabled = false; binding.enabled = false;
        expect(await service.verifyAccessToken(tokens.accessToken)).not.toBeNull();
        expect(await service.rotateRefreshToken(tokens.refreshToken)).not.toBeNull();
        await expect(service.issue(user, "local-password", "default-client")).rejects.toThrow();
    });
    it("carries a declared provider lease through refresh and refuses its expired boundary", async () => {
        const { service, user, rows } = setup();
        const lease = new Date(Date.now()+30_000);
        const tokens = await service.issueFor(user, { realmId:"1",realmKey:"default-client",identityDomainId:"2",enabled:true } as any,"3","generic-oidc",lease);
        const rotated = await service.rotateRefreshToken(tokens.refreshToken);expect(rotated).not.toBeNull();
        const latest=rows.find(row=>row.sid===rotated.sessionId);
        expect(latest.metadata.providerLeaseExpiresAt).toBe(lease.toISOString());
        latest.metadata.providerLeaseExpiresAt=new Date(0).toISOString();
        expect(await service.rotateRefreshToken(rotated.refreshToken)).toBeNull();
    });

});
