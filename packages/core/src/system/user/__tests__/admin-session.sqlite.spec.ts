import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import { genSalt, hash } from "bcryptjs";
import request from "supertest";
import { randomBytes } from "crypto";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { UserEntity } from "../user.entity";
import { UserService } from "../user.service";
import { JwtService } from "@nestjs/jwt";
import { ATOMIC_CACHE_SERVICE } from "../../cache/cache.constants";
import { AdminSessionService } from "../admin-session.service";
import { AuthControlPlaneService } from "../../client-auth/auth-control-plane.service";
import { AuthRealmEntity } from "../../client-auth/entities/auth-realm.entity";
import { AuthRealmConnectionEntity } from "../../client-auth/entities/auth-realm-connection.entity";
import { AdminAuthIdentityEntity, AdminAuthIdentityStatus } from "../../client-auth/entities/admin-auth-identity.entity";

describe("administrator sessions on isolated SQLite and real HTTP", () => {
    let app: any, connection: Connection, users: UserService, member: UserEntity, ownerToken: string, directory: string, atomic: any, jwt: JwtService;
    const original = { ...process.env };
    const password = randomBytes(24).toString("base64url");
    const sessionLifetime = 7 * 24 * 60 * 60;
    const api = () => request(app.getHttpServer());
    const login = () => api().post("/api/login").send({ account: member.account, password });
    beforeAll(async () => {
        directory = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-admin-session-")));
        mkdirSync(join(directory, "media"));
        Object.assign(process.env, { NODE_ENV: "e2e", TEST_MODE: "true", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: join(directory, "db.sqlite"), CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: join(directory, "media"), JWT_SECRET: randomBytes(32).toString("hex"), JWT_EXPIRES_IN: "7d", JWT_REFRESH_EXPIRES_IN: "7d", AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
        const { AppModule } = require("../../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        connection = module.get(Connection); users = module.get(UserService);
        atomic = module.get(ATOMIC_CACHE_SERVICE); jwt = module.get(JwtService);
        await connection.runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.listen(0, "127.0.0.1");
        expect((await api().post("/api/setup/initialize").send({ account: "session_owner", password })).status).toBe(201);
        ownerToken = (await api().post("/api/login").send({ account: "session_owner", password })).body.data.accessToken;
    }, 60000);
    beforeEach(async () => {
        const salt = await genSalt();
        member = await connection.getRepository(UserEntity).save({ account: "session_" + randomBytes(6).toString("hex"), password: await hash(password, salt), salt, status: 1, isDeleted: 1, type: 1 });
    });
    afterAll(async () => {
        if (app) await app.close();
        for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
        Object.assign(process.env, original);
        if (directory) rmSync(directory, { recursive: true, force: true });
    });

    it("keeps a normal login usable until the seven-day deadline", async () => {
        const issuedAt = Math.floor(Date.now() / 1000) * 1000;
        const time = jest.spyOn(Date, "now").mockReturnValue(issuedAt);
        try {
            const signedIn = await login();
            expect(signedIn.body.code).toBe(200);
            const { accessToken, session } = signedIn.body.data;
            const expiresAt = issuedAt + sessionLifetime * 1000;
            expect(session.expiresAt).toBe(expiresAt);
            expect(jwt.decode(accessToken.slice("Bearer ".length))).toMatchObject({ exp: expiresAt / 1000 });
            time.mockReturnValue(expiresAt - 1000);
            const status = () => api().get("/api/auth/admin/session").set("Authorization", accessToken);
            expect((await status()).status).toBe(200);
            time.mockReturnValue(expiresAt);
            expect((await status()).status).toBe(401);
        } finally { time.mockRestore(); }
    });

    it("two logins in one second have independent sessions; logout revokes only one and all its renewed tokens", async () => {
        const time = jest.spyOn(Date, "now").mockReturnValue(Date.now());
        try {
            const first = (await login()).body.data.accessToken, second = (await login()).body.data.accessToken;
            expect(first).not.toBe(second);
            const identity = await users.verifyToken(first), other = await users.verifyToken(second);
            expect(identity.sid).not.toBe(other.sid);
            const renewed = await api().post("/api/update/token").set("Authorization", first);
            expect(renewed.body.code).toBe(200);
            expect((await users.verifyToken(renewed.body.data.accessToken)).sid).toBe(identity.sid);
            const { token: child } = await users.mintEmbedToken(identity, { ownerKey: "demo", serviceKey: "demo", scope: "demo" });
            expect(await users.verifyToken(child)).not.toBeNull();
            expect((await api().post("/api/auth/admin/logout").set("Authorization", first)).status).toBe(200);
            for (const value of [first, renewed.body.data.accessToken, child]) expect(await users.verifyToken(value)).toBeNull();
            expect((await api().post("/api/update/token").set("Authorization", renewed.body.data.accessToken)).status).toBe(401);
            expect(await users.verifyToken(second)).not.toBeNull();
        } finally { time.mockRestore(); }
    });

    it("all-device logout revokes distinct sessions without affecting another administrator", async () => {
        const first = (await login()).body.data.accessToken, second = (await login()).body.data.accessToken;
        expect((await api().post("/api/auth/admin/logout-all").set("Authorization", first).send({ id: "another-user" })).status).toBe(200);
        expect(await users.verifyToken(first)).toBeNull(); expect(await users.verifyToken(second)).toBeNull();
        expect(await users.verifyToken(ownerToken)).not.toBeNull();
    });

    it("delegation reports its actual remaining lifetime near parent expiry instead of claiming 120 seconds", async () => {
        const value = (await login()).body.data.accessToken, parent = await users.verifyToken(value);
        const time = jest.spyOn(Date, "now").mockReturnValue((parent.exp - 30) * 1000);
        try {
            const child = await users.mintEmbedToken(parent, { ownerKey: "demo", serviceKey: "demo", scope: "demo" });
            expect(child.expiresIn).toBe(30);
            expect(jwt.decode(child.token)).toMatchObject({ parentSid: parent.sid, exp: parent.exp });
        } finally { time.mockRestore(); }
    });

    it("state failures are 503 on HTTP, refresh and introspection rather than a signature-only fallback", async () => {
        const token = (await login()).body.data.accessToken;
        const fault = jest.spyOn(atomic, "get").mockRejectedValue(new Error("isolated state failure"));
        try {
            expect((await api().get("/api/user/me").set("Authorization", token)).status).toBe(503);
            expect((await api().post("/api/update/token").set("Authorization", token)).status).toBe(503);
            expect((await api().post("/api/auth/introspect").send({ token, type: "admin" })).status).toBe(503);
        } finally { fault.mockRestore(); }
    });

    it("legacy JWT guard and Passport on the actual category route enforce revocation and propagate state faults", async () => {
        const signedIn = await api().post("/api/login").send({ account: "session_owner", password });
        const value = signedIn.body.data.accessToken;
        expect((await api().get("/api/category").set("Authorization", value)).status).toBe(200);
        // A credential-state read failure must surface as 503, never a silent 200 fallback.
        // Reject the state read outright so the assertion holds regardless of how many atomic
        // reads the auth chain makes — counting specific reads here broke when the chain shrank.
        const fault = jest.spyOn(atomic, "get").mockRejectedValue(new Error("isolated legacy credential-state failure"));
        try { expect((await api().get("/api/category").set("Authorization", value)).status).toBe(503); }
        finally { fault.mockRestore(); }
        expect((await api().post("/api/auth/admin/logout").set("Authorization", value)).status).toBe(200);
        expect((await api().get("/api/category").set("Authorization", value)).status).toBe(401);
        expect((await api().get("/api/category").set("Authorization", ownerToken)).status).toBe(200);
    });

    it("rejects the obsolete sid-less token and permits an expired access token only to revoke its still-live sid", async () => {
        const token = (await login()).body.data.accessToken;
        const identity = await users.verifyToken(token);
        const old = jwt.sign({ id: identity.id, credentialVersion: identity.credentialVersion });
        expect(await users.verifyToken(old)).toBeNull();
        const expired = jwt.sign({ id: identity.id, credentialVersion: identity.credentialVersion, purpose: identity.purpose, sid: identity.sid, type: identity.type }, { expiresIn: -1, audience: identity.aud });
        expect((await api().get("/api/auth/admin/session").set("Authorization", "Bearer " + expired)).status).toBe(401);
        expect((await api().post("/api/auth/admin/logout").set("Authorization", "Bearer " + expired)).status).toBe(200);
        expect(await users.verifyToken(token)).toBeNull();
    });

    it("a temporary credential only opens bounded recovery, rejects normal APIs and is consumed by exactly one concurrent change", async () => {
        const reset = await api().put(`/api/user/password/reset/${member.id}`).set("Authorization", ownerToken);
        expect(reset.body.code).toBe(200);
        const signedIn = await api().post("/api/login").send({ account: member.account, password: reset.body.data.temporaryPassword });
        expect(signedIn.body.code).toBe(200);
        const me = await api().get("/api/user/me").set("Authorization", signedIn.body.data.accessToken);
        const token = signedIn.body.data.accessToken;
        expect(me.status).toBe(401);
        expect(reset.body.data).toMatchObject({ requiresPasswordChange: true });
        expect(reset.body.data.expiresAt).toBeGreaterThan(Date.now());
        expect(signedIn.body.data.session).toMatchObject({ purpose: "password-change" });
        expect(signedIn.body.data.session.expiresAt).toBeLessThanOrEqual(Date.now() + 900000);
        expect(signedIn.body.data).not.toHaveProperty("user");
        expect((await api().get("/api/auth/admin/session").set("Authorization", token)).body.data.purpose).toBe("password-change");
        for (const path of ["/api/update/token", "/api/auth/admin/logout-all", "/api/auth/embed/demo/session", "/api/changePassword"])
            expect((await api().post(path).set("Authorization", token).send({ password: reset.body.data.temporaryPassword, newPassword: "different-password" })).status).toBe(401);
        expect((await api().post("/api/auth/introspect").send({ token, type: "admin" })).body.data.active).toBe(false);
        const recover = (newPassword: string) => api().post("/api/auth/admin/recovery").set("Authorization", token).send({ newPassword });
        expect((await recover(reset.body.data.temporaryPassword)).status).toBe(400);
        expect((await recover("字".repeat(30))).status).toBe(400);
        const results = await Promise.all([recover(password), recover(password)]);
        expect(results.map(result => result.status).sort()).toEqual([200, 401]);
        const success = results.find(result => result.status === 200);
        expect(success.body.data.passwordChanged).toBe(true);
        expect((await api().get("/api/user/me").set("Authorization", success.body.data.accessToken)).status).toBe(200);
        expect((await api().get("/api/auth/admin/session").set("Authorization", token)).status).toBe(401);
        expect((await login()).body.code).toBe(200);
        expect((await api().post("/api/login").send({ account: member.account, password: reset.body.data.temporaryPassword })).body.code).not.toBe(200);
    });

    it("expiry rejects both an outstanding recovery session and a new temporary-password login", async () => {
        const reset = await api().put(`/api/user/password/reset/${member.id}`).set("Authorization", ownerToken);
        const response = await api().post("/api/login").send({ account: member.account, password: reset.body.data.temporaryPassword });
        const token = response.body.data.accessToken;
        await connection.getRepository(UserEntity).update(member.id, { temporaryPasswordExpiresAt: Date.now() - 1 });
        expect((await api().get("/api/auth/admin/session").set("Authorization", token)).status).toBe(401);
        expect((await api().post("/api/auth/admin/recovery").set("Authorization", token).send({ newPassword: password })).status).toBe(401);
        expect((await api().post("/api/login").send({ account: member.account, password: reset.body.data.temporaryPassword })).body.code).not.toBe(200);
    });

    it("a committed recovery remains successful if allocating the new session fails", async () => {
        const reset = await api().put(`/api/user/password/reset/${member.id}`).set("Authorization", ownerToken);
        const response = await api().post("/api/login").send({ account: member.account, password: reset.body.data.temporaryPassword });
        const failure = jest.spyOn(app.get(AdminSessionService), "create").mockRejectedValue(new Error("isolated allocation failure"));
        try {
            const result = await api().post("/api/auth/admin/recovery").set("Authorization", response.body.data.accessToken).send({ newPassword: password });
            expect(result.status).toBe(200);
            expect(result.body.data).toEqual({ passwordChanged: true, requiresLogin: true });
        } finally { failure.mockRestore(); }
        expect((await login()).body.code).toBe(200);
        expect(await users.verifyToken(response.body.data.accessToken, { allowPasswordChange: true })).toBeNull();
    });

    it("concurrent refresh and logout cannot recreate a revoked record, including after a full application restart", async () => {
        const first = (await login()).body.data.accessToken, second = (await login()).body.data.accessToken;
        const result = await Promise.all([
            ...Array.from({ length: 8 }, () => api().post("/api/update/token").set("Authorization", first)),
            api().post("/api/auth/admin/logout").set("Authorization", first),
        ]);
        expect(result.at(-1).status).toBe(200);
        for (const refresh of result.slice(0, -1)) {
            expect([201, 401]).toContain(refresh.status);
            if (refresh.body.data?.accessToken) expect(await users.verifyToken(refresh.body.data.accessToken)).toBeNull();
        }
        const { AppModule } = require("../../../app.module");
        await app.close(); app = undefined;
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        connection = module.get(Connection); users = module.get(UserService);
        await connection.runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.listen(0, "127.0.0.1");
        expect((await api().get("/api/user/me").set("Authorization", first)).status).toBe(401);
        expect((await api().get("/api/user/me").set("Authorization", second)).status).toBe(200);
        expect((await api().get("/api/user/me").set("Authorization", ownerToken)).status).toBe(200);
    }, 60000);

    it("SSO sessions die in lockstep with password sessions: connection disable kills only SSO, credential bump kills both (task 5.2)", async () => {
        const control = app.get(AuthControlPlaneService);
        const adminSessions = app.get(AdminSessionService);
        const created = await control.createConnection({
            connectionKey: "session_feishu_admin", displayName: "飞书管理登录", driverKey: "feishu-web", applicationKey: "admin-app",
            publicConfig: { appId: "cli_session_fixture", redirectUri: "https://console.example.com/api/auth/callback", subject: "union_id" },
            runtimeSecret: { appSecret: "session-fixture-secret" },
        } as any, String(member.id));
        // 发布关系 + 预绑定行(review M5):会话来源纪元来自发布关系,预绑定行参与吊销判定。
        const realms = connection.getRepository(AuthRealmEntity);
        const realm = await realms.save(realms.create({ realmKey: "console_session", name: "Console", enabled: true,
            applicationKey: "admin-app", identityDomainId: String((await connection.query(`SELECT identity_domain_id AS d FROM op_auth_identity_domain LIMIT 1`))[0].d),
            publicConfig: { completionRedirectUri: "https://console.example.com/sso/callback" } } as never) as unknown as AuthRealmEntity);
        const connectionId = String((created as any).connectionId);
        const bindings = connection.getRepository(AuthRealmConnectionEntity);
        const binding = await bindings.save(bindings.create({ realmId: String(realm.realmId), connectionId, enabled: true, isDefault: true, displayOrder: 0 } as never) as unknown as AuthRealmConnectionEntity);
        const links = connection.getRepository(AdminAuthIdentityEntity);
        const link = await links.save(links.create({ userId: String(member.id), connectionId,
            issuer: "https://open.feishu.cn", subject: "ou_session_1", status: AdminAuthIdentityStatus.LINKED, verifiedAt: new Date() } as never) as unknown as AdminAuthIdentityEntity);
        const source = { authMethod: "sso" as const, connectionId, realmId: String(realm.realmId), adminIdentityId: String(link.adminIdentityId) };
        const passwordToken = (await login()).body.data.accessToken;
        const sso = await adminSessions.create(String(member.id), member.credentialVersion, "normal", undefined, source);
        const probe = (token: string) => api().get("/api/auth/admin/session").set("Authorization", token);
        expect((await probe(passwordToken)).status).toBe(200);
        expect((await probe(sso.accessToken)).status).toBe(200);

        // 解除预绑定(review M5):管理会话即时失效,不再等到自然过期。
        link.status = AdminAuthIdentityStatus.REVOKED;
        await links.save(link);
        expect((await probe(sso.accessToken)).status).toBe(401);
        link.status = AdminAuthIdentityStatus.LINKED;
        await links.save(link);

        // 解除发布(binding 禁用):等价 revokeByRealmConnection,SSO 会话失效。
        binding.enabled = false;
        await bindings.save(binding);
        expect((await probe(sso.accessToken)).status).toBe(401);
        binding.enabled = true;
        await bindings.save(binding);

        // 连接停用(revoke 语义,sessionVersion bump):只杀该连接的 SSO 会话,密码会话不受影响。
        await control.setConnectionStatus("session_feishu_admin", false, String(member.id), "revoke");
        expect((await probe(sso.accessToken)).status).toBe(401);
        expect((await probe(passwordToken)).status).toBe(200);

        // 全端登出(credential_version bump):SSO 会话与密码会话一并失效。
        await control.setConnectionStatus("session_feishu_admin", true, String(member.id));
        const renewedSso = await adminSessions.create(String(member.id), member.credentialVersion, "normal", undefined, source);
        expect((await probe(renewedSso.accessToken)).status).toBe(200);
        expect((await api().post("/api/auth/admin/logout-all").set("Authorization", passwordToken)).status).toBe(200);
        expect((await probe(renewedSso.accessToken)).status).toBe(401);
        expect((await probe(passwordToken)).status).toBe(401);
    }, 60000);
});
