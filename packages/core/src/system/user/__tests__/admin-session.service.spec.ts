import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { AdminSessionService } from "../admin-session.service";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "../../client-auth/entities/admin-auth-identity.entity";
import { AuthRealmConnectionEntity } from "../../client-auth/entities/auth-realm-connection.entity";
import { AuthProviderIntegrationEntity } from "../../client-auth/onboarding/auth-provider-integration.entity";

/** IAtomicCacheService 的内存替身:setIfAbsent/get/delete 即服务真实使用的面。 */
function memoryState() {
    const store = new Map<string, any>();
    const key = (namespace: string, sid: string) => `${namespace}:${sid}`;
    return {
        store,
        setIfAbsent: jest.fn(async (namespace: string, sid: string, value: any) => { if (store.has(key(namespace, sid))) return false; store.set(key(namespace, sid), value); return true; }),
        get: jest.fn(async (namespace: string, sid: string) => store.has(key(namespace, sid)) ? { hit: true, value: store.get(key(namespace, sid)) } : { hit: false }),
        delete: jest.fn(async (namespace: string, sid: string) => { store.delete(key(namespace, sid)); }),
    };
}

/**
 * 来源三纪元 + 预绑定行的内存替身(与 C 端 sourceVersions 同构)。
 * rows: connections/bindings/links/integrations 四组表,按 pk 匹配。
 */
function service(rows: { connections?: any[]; bindings?: any[]; links?: any[]; integrations?: any[] } = {}) {
    const state = memoryState();
    const config = new ConfigService({ jwt: { expiresin: 300, refreshExpiresIn: 3600 } });
    const jwt = new JwtService({ secret: "unit-test-secret" });
    const table = (entries: any[], key: string) => jest.fn(async ({ where }: any) =>
        entries.find((row) => String(row[key]) === String(where[key])) || null);
    const repos = {
        [AuthRealmConnectionEntity as any]: { find: jest.fn(async ({ where }: any) => (rows.bindings || []).filter((row) =>
            String(row.connectionId) === String(where.connectionId) && (!where.realmId || String(row.realmId) === String(where.realmId)))) , findOne: jest.fn(async ({ where }: any) =>
            (rows.bindings || []).find((row) => String(row.connectionId) === String(where.connectionId) && String(row.realmId) === String(where.realmId)) || null) },
        [AdminAuthIdentityEntity as any]: { findOne: table(rows.links || [], "adminIdentityId") },
        [AuthProviderIntegrationEntity as any]: { findOne: table(rows.integrations || [], "integrationId") },
    };
    const authConnections: any = {
        findOne: jest.fn(async ({ where }: any) => (rows.connections || []).find((row) => String(row.connectionId) === String(where.connectionId)) || null),
        manager: { getRepository: jest.fn((entity: any) => repos[entity as any]) },
    };
    return { sessions: new AdminSessionService(authConnections as any, state as any, config, jwt), state, jwt, authConnections };
}

const SSO_SOURCE = { authMethod: "sso", connectionId: "c9", realmId: "r1", adminIdentityId: "link-1" } as const;

function ssoRows(overrides: { connection?: any; binding?: any; link?: any; integration?: any } = {}) {
    const pick = (value: any, fallback: any) => (value === undefined ? fallback : value);
    return {
        connections: [pick(overrides.connection, { connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1, integrationId: null })].filter(Boolean),
        bindings: [pick(overrides.binding, { realmId: "r1", connectionId: "c9", enabled: true, sessionVersion: 1 })].filter(Boolean),
        links: [pick(overrides.link, { adminIdentityId: "link-1", userId: "7", status: AdminAuthIdentityStatus.LINKED })].filter(Boolean),
        integrations: overrides.integration ? [overrides.integration] : [],
    };
}

describe("AdminSessionService session-record source extension (task 5.1)", () => {
    it("keeps the JWT payload contract unchanged while stamping SSO provenance in the server-side record", async () => {
        const { sessions, state, jwt } = service(ssoRows());
        const issued = await sessions.create("7", 3, "normal", undefined, SSO_SOURCE);
        const payload = jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        expect(payload).toMatchObject({ id: "7", credentialVersion: 3, purpose: "normal" });
        expect(typeof payload.sid).toBe("string");
        // authMethod/connectionId 只写会话册,绝不进 JWT。
        expect(payload).not.toHaveProperty("authMethod");
        expect(payload).not.toHaveProperty("connectionId");

        const record = await sessions.read(payload as any);
        expect(record).toMatchObject({ userId: "7", credentialVersion: 3, purpose: "normal", authMethod: "sso", connectionId: "c9", realmId: "r1", adminIdentityId: "link-1" });
        expect(record!.connectionSessionVersion).toBe(1);
        expect(record!.bindingSessionVersion).toBe(1);
        const stored = [...state.store.values()][0];
        expect(stored).toMatchObject({ authMethod: "sso", connectionId: "c9", connectionSessionVersion: 1, bindingSessionVersion: 1, integrationSessionVersion: 1, adminIdentityId: "link-1" });

        // renew 仍是同一份记录,签出的令牌同样不含来源字段。
        const renewed = await sessions.renew(payload as any);
        const renewedPayload = jwt.decode(renewed.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        expect(renewedPayload).not.toHaveProperty("authMethod");
    });

    it("leaves password sessions unmarked and free of any connection lookup", async () => {
        const { sessions, state, jwt, authConnections } = service();
        const issued = await sessions.create("8", 1);
        const payload = jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        const record = await sessions.read(payload as any);
        expect(record).toMatchObject({ userId: "8", purpose: "normal" });
        expect(record!.authMethod).toBeUndefined();
        expect(record!.connectionId).toBeUndefined();
        expect([...state.store.values()][0]).not.toHaveProperty("authMethod");
        expect(authConnections.findOne).not.toHaveBeenCalled();

        // 吊销语义不变:删除会话册后 read 落空。
        await sessions.revoke(payload.sid as string);
        expect(await sessions.read(payload as any)).toBeNull();
    });

    it("refuses to issue an SSO session when the publish record or pre-bound link is missing (fail-closed)", async () => {
        const { sessions: noBinding } = service(ssoRows({ binding: null }));
        await expect(noBinding.create("7", 3, "normal", undefined, SSO_SOURCE)).rejects.toThrow("unavailable");
        const { sessions: noLink } = service(ssoRows({ link: null }));
        await expect(noLink.create("7", 3, "normal", undefined, SSO_SOURCE)).rejects.toThrow("unavailable");
    });
});

describe("AdminSessionService SSO revocation equivalence (task 5.2 + review M5)", () => {
    async function ssoSession(rows: ReturnType<typeof ssoRows>) {
        const env = service(rows);
        const issued = await env.sessions.create("7", 3, "normal", undefined, SSO_SOURCE);
        const payload = env.jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        return { ...env, payload };
    }

    it("kills the SSO session when the connection is disabled, archived or its session version bumps", async () => {
        const connection = { connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1, integrationId: null };
        const { sessions, payload } = await ssoSession(ssoRows({ connection }));
        expect(await sessions.read(payload as any)).not.toBeNull();

        connection.sessionVersion = 2;
        expect(await sessions.read(payload as any)).toBeNull();

        connection.sessionVersion = 1;
        connection.enabled = false;
        expect(await sessions.read(payload as any)).toBeNull();

        connection.enabled = true;
        connection.archivedAt = new Date();
        expect(await sessions.read(payload as any)).toBeNull();

        connection.archivedAt = null;
        expect(await sessions.read(payload as any)).not.toBeNull();
    });

    it("kills the session when the pre-bound identity is revoked, the binding is disabled or the integration version bumps (review M5)", async () => {
        const binding = { realmId: "r1", connectionId: "c9", enabled: true, sessionVersion: 1 };
        const link = { adminIdentityId: "link-1", userId: "7", status: AdminAuthIdentityStatus.LINKED };
        const integration = { integrationId: "i1", sessionVersion: 1 };
        const connection = { connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1, integrationId: "i1" };
        const { sessions, payload } = await ssoSession(ssoRows({ connection, binding, link, integration }));
        expect(await sessions.read(payload as any)).not.toBeNull();

        // 解除预绑定(REVOKED):管理会话即时失效——与 C 端吊销等价,不再等到 2h 自然过期。
        link.status = AdminAuthIdentityStatus.REVOKED;
        expect(await sessions.read(payload as any)).toBeNull();
        link.status = AdminAuthIdentityStatus.LINKED;

        // 解除发布(binding 禁用/sessionVersion bump):等价 revokeByRealmConnection。
        binding.enabled = false;
        expect(await sessions.read(payload as any)).toBeNull();
        binding.enabled = true;
        binding.sessionVersion = 2;
        expect(await sessions.read(payload as any)).toBeNull();
        binding.sessionVersion = 1;

        // 来源纪元 bump:等价来源 sessionVersion 吊销。
        integration.sessionVersion = 2;
        expect(await sessions.read(payload as any)).toBeNull();
        integration.sessionVersion = 1;
        expect(await sessions.read(payload as any)).not.toBeNull();
    });

    it("fails closed when the connection disappears or the record is missing provenance fields", async () => {
        const rows = ssoRows();
        const { sessions, payload, state } = await ssoSession(rows);
        expect(await sessions.read(payload as any)).not.toBeNull();

        // 签发后连接消失:read 一律落空(fail-closed,不放行无来源会话)
        rows.connections.length = 0;
        expect(await sessions.read(payload as any)).toBeNull();
        rows.connections.push({ connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1, integrationId: null });

        // 会话册记录缺少来源字段(fail-closed):视为失效
        const stored = [...state.store.values()][0];
        delete stored.adminIdentityId;
        expect(await sessions.read(payload as any)).toBeNull();
        stored.adminIdentityId = "link-1";

        // SSO 会话同样受 record↔payload 的 credentialVersion 一致性约束
        // (对 DB 用户版本的比较在 JWT strategy 的 isCurrentCredential,对两种会话一视同仁)。
        const { sessions: s3, jwt } = service(ssoRows());
        const issued = await s3.create("7", 3, "normal", undefined, SSO_SOURCE);
        const p3 = jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        const forged = { ...p3, credentialVersion: 3 + 1 } as any;
        expect(await s3.read(forged)).toBeNull();
    });
});
