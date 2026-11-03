import { ConfigService } from "@nestjs/config";
import { JwtService } from "@nestjs/jwt";
import { AdminSessionService } from "../admin-session.service";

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

function service(connections: any[] = []) {
    const state = memoryState();
    const config = new ConfigService({ jwt: { expiresin: 300, refreshExpiresIn: 3600 } });
    const jwt = new JwtService({ secret: "unit-test-secret" });
    const authConnections: any = {
        findOne: jest.fn(async ({ where }: any) => connections.find((row) => String(row.connectionId) === String(where.connectionId)) || null),
    };
    return { sessions: new AdminSessionService(authConnections as any, state as any, config, jwt), state, jwt, authConnections };
}

describe("AdminSessionService session-record source extension (task 5.1)", () => {
    it("keeps the JWT payload contract unchanged while stamping SSO provenance in the server-side record", async () => {
        const { sessions, state, jwt } = service([{ connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1 }]);
        const issued = await sessions.create("7", 3, "normal", undefined, { authMethod: "sso", connectionId: "c9", connectionSessionVersion: 1 });
        const payload = jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        expect(payload).toMatchObject({ id: "7", credentialVersion: 3, purpose: "normal" });
        expect(typeof payload.sid).toBe("string");
        // authMethod/connectionId 只写会话册,绝不进 JWT。
        expect(payload).not.toHaveProperty("authMethod");
        expect(payload).not.toHaveProperty("connectionId");

        const record = await sessions.read(payload as any);
        expect(record).toMatchObject({ userId: "7", credentialVersion: 3, purpose: "normal", authMethod: "sso", connectionId: "c9", connectionSessionVersion: 1 });
        const stored = [...state.store.values()][0];
        expect(stored).toMatchObject({ authMethod: "sso", connectionId: "c9", connectionSessionVersion: 1 });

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
});

describe("AdminSessionService SSO revocation equivalence (task 5.2)", () => {
    async function ssoSession(connections: any[]) {
        const env = service(connections);
        const issued = await env.sessions.create("7", 3, "normal", undefined, { authMethod: "sso", connectionId: "c9", connectionSessionVersion: connections[0]?.sessionVersion || 1 });
        const payload = env.jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        return { ...env, payload };
    }

    it("kills the SSO session when the connection is disabled, archived or its session version bumps", async () => {
        const connection = { connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1 };
        const { sessions, payload } = await ssoSession([connection]);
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

    it("fails closed when the connection disappears or the record is missing provenance fields", async () => {
        const { sessions, payload } = await ssoSession([{ connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1 }]);
        expect(await sessions.read(payload as any)).not.toBeNull();

        const gone = await ssoSession([]);
        expect(await gone.sessions.read(gone.payload as any)).toBeNull();

        // SSO 会话同样受 record↔payload 的 credentialVersion 一致性约束
        // (对 DB 用户版本的比较在 JWT strategy 的 isCurrentCredential,对两种会话一视同仁)。
        const { sessions: s3, jwt } = service([{ connectionId: "c9", enabled: true, archivedAt: null, sessionVersion: 1 }]);
        const issued = await s3.create("7", 3, "normal", undefined, { authMethod: "sso", connectionId: "c9", connectionSessionVersion: 1 });
        const p3 = jwt.decode(issued.accessToken.replace("Bearer ", "")) as Record<string, unknown>;
        const forged = { ...p3, credentialVersion: 3 + 1 } as any;
        expect(await s3.read(forged)).toBeNull();
    });
});
