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

    it("persists verifiedOidcActor only for generic-oidc, preserves it with centerId across rotation, and enforces strict readVerifiedOidcActor bounds", async () => {
        const { service, user, rows, connection, binding, realm, state } = setup();
        const oidcConnection: any = Object.assign(connection, { connectionKey: "sso-oidc", driverKey: "generic-oidc", archivedAt: null });
        const connectionsMock = (service as any).connections;
        connectionsMock.findOne = jest.fn(async ({ where }: any) => {
            if (where.enabled === true && !oidcConnection.enabled) return null;
            if (where.connectionKey && where.connectionKey !== oidcConnection.connectionKey) return null;
            if (where.connectionId && String(where.connectionId) !== String(oidcConnection.connectionId)) return null;
            return oidcConnection;
        });
        const values = new Map<string, unknown>();
        const revoked = new Set<string>();
        state.getTransaction = jest.fn(async (key: string) => values.get(key));
        state.claimTransaction = jest.fn(async () => true);
        state.updateTransaction = jest.fn(async (key: string, value: unknown) => { values.set(key, value); });
        state.isSessionRevoked = jest.fn(async (id: string) => revoked.has(id));
        state.revokeSession = jest.fn(async (id: string) => { revoked.add(id); });
        jest.spyOn(service, "siteLoginEnabled").mockReturnValue(true);

        const actor = { issuer: "https://idp.example.com", subject: "sub-123" };
        const issued = await service.issueFor(user, realm as any, "3", "generic-oidc", undefined, undefined, undefined, undefined, undefined, actor);
        expect(issued.centerId).toBeTruthy();
        expect(rows[0].metadata.verifiedOidcActor).toEqual(actor);
        const jwtPayload = new JwtService({ secret: "test-secret" }).verify(issued.accessToken, { issuer: "test-auth", audience: "client" });
        expect(jwtPayload).not.toHaveProperty("verifiedOidcActor");
        expect(jwtPayload).not.toHaveProperty("issuer");
        expect(await service.verifyAccessToken(issued.accessToken)).not.toHaveProperty("verifiedOidcActor");

        const beforeRead = Date.now();
        const receipt = await service.readVerifiedOidcActor(issued.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        });
        expect(receipt).toMatchObject({
            issuer: "https://idp.example.com",
            subject: "sub-123",
            realmKey: "default-client",
            connectionKey: "sso-oidc",
        });
        const expiresMs = Date.parse(receipt!.expiresAt);
        expect(expiresMs).toBeGreaterThan(beforeRead);
        expect(expiresMs).toBeLessThanOrEqual(Date.now() + 30_000);

        // Non-generic-oidc sessions never persist verifiedOidcActor even when supplied.
        const localIssued = await service.issueFor(user, realm as any, "3", "local-password", undefined, undefined, undefined, undefined, undefined, actor);
        expect(rows.find(row => row.sid === localIssued.sessionId)?.metadata.verifiedOidcActor).toBeUndefined();
        expect(await service.readVerifiedOidcActor(localIssued.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();

        // Refresh rotation preserves both centerId and verifiedOidcActor.
        const rotated = await service.rotateRefreshToken(issued.refreshToken);
        expect(rotated).not.toBeNull();
        expect(rotated!.centerId).toBe(issued.centerId);
        expect(rows.find(row => row.sid === rotated!.sessionId)?.metadata.verifiedOidcActor).toEqual(actor);
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toMatchObject({ issuer: "https://idp.example.com", subject: "sub-123" });

        // Wrong realm, connectionKey, or issuer must fail closed.
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "other-realm", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "other-conn", issuer: "https://idp.example.com",
        })).toBeNull();
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://evil.example.com",
        })).toBeNull();

        // Disabled connection, archived connection, and disabled binding must fail closed.
        oidcConnection.enabled = false;
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();
        oidcConnection.enabled = true;
        oidcConnection.archivedAt = new Date();
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();
        oidcConnection.archivedAt = null;
        binding.enabled = false;
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();
        binding.enabled = true;

        // Revoking the center session immediately revokes readVerifiedOidcActor.
        await service.revokeCenter(rotated!.centerId!);
        expect(await service.readVerifiedOidcActor(rotated!.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();

        // Direct session revocation also fails closed.
        const fresh = await service.issueFor(user, realm as any, "3", "generic-oidc", undefined, undefined, undefined, undefined, undefined, actor);
        await service.revoke(fresh.sessionId);
        expect(await service.readVerifiedOidcActor(fresh.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        })).toBeNull();

        // Short provider lease clamps readVerifiedOidcActor receipt expiresAt below 30s.
        const shortLease = new Date(Date.now() + 8_000);
        const leased = await service.issueFor(user, realm as any, "3", "generic-oidc", shortLease, undefined, undefined, undefined, undefined, actor);
        const leasedReceipt = await service.readVerifiedOidcActor(leased.accessToken, {
            realmKey: "default-client", connectionKey: "sso-oidc", issuer: "https://idp.example.com",
        });
        expect(leasedReceipt).not.toBeNull();
        expect(Date.parse(leasedReceipt!.expiresAt)).toBeLessThanOrEqual(shortLease.getTime());
    });

});
