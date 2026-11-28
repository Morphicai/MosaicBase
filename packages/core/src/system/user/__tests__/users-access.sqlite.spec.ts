import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import { genSalt, hash } from "bcryptjs";
import request from "supertest";
import { randomBytes } from "crypto";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { UserEntity } from "../user.entity";
import { OperationLogEntity } from "../../../shared/entities/operation-log.entity";
import { UserService } from "../user.service";

const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("administrator lifecycle through actual SQLite and HTTP", () => {
    let app: any, connection: Connection, users: UserService, directory: string, ownerToken: string, targetToken: string, managerToken: string, ownerId: string, targetId: string, roleId: string, temporaryPassword: string;
    const original = { ...process.env };
    const password = "  lifecycle-password  ";
    const api = (): any => { const agent = request(app.getHttpServer()); return Object.fromEntries(["post", "get", "put", "delete"].map(method => [method, (path: string) => agent[method](path).timeout({ deadline: 8000 })])); };
    const login = (account: string, value = password) => api().post("/api/login").send({ account, password: value,  });
    beforeAll(async () => {
        directory = mkdtempSync(join(tmpdir(), "mosaic-users-"));
        Object.assign(process.env, { NODE_ENV: "e2e", TEST_MODE: "true", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: join(directory, "db.sqlite"), CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: storageTestRoot, JWT_SECRET: randomBytes(32).toString("hex"), BACKUP_ENCRYPTION_SECRET: randomBytes(32).toString("hex"), AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
        const { AppModule } = require("../../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        connection = module.get(Connection); users = module.get(UserService); await connection.runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix("api"); app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.init();
        expect((await api().post("/api/setup/initialize").send({ account: "lifecycle_owner", password })).status).toBe(201);
        ownerToken = (await login("lifecycle_owner")).body.data.accessToken;
        ownerId = (await api().get("/api/user/me").set("Authorization", ownerToken)).body.data.id;
    }, 60000);
    afterAll(async () => { if (app) await app.close();
            require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true }); for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key]; Object.assign(process.env, original); if (directory) rmSync(directory, { recursive: true, force: true }); }, 30000);
    it("only authorized operators create accounts, optional empty contacts never match all users", async () => {
        expect([401,403]).toContain((await api().post("/api/register").send({ account: "anonymous_create", password })).status);
        for (const account of ["lifecycle_target", "lifecycle_manager"]) {
            const result = await api().post("/api/register").set("Authorization", ownerToken).send({ account, password, email: "", phoneNum: "" });
            expect(result.status).toBe(201); expect(result.body.code).toBe(200); expect(result.body.data.type).toBe(1);
            for (const key of ["password", "salt", "credentialVersion"]) expect(result.body.data).not.toHaveProperty(key);
            if (account === "lifecycle_target") targetId = String(result.body.data.id);
        }
        targetToken = (await login("lifecycle_target")).body.data.accessToken;
        expect(typeof targetToken).toBe("string");
        expect((await api().post("/api/register").set("Authorization", targetToken).send({ account: "unauthorized_create", password })).status).toBe(403);
    });
    it("role binding is readable, profile-only saves preserve it, explicit clearing removes permissions", async () => {
        const role = await api().post("/api/role").set("Authorization", ownerToken).send({ name: "Lifecycle reader", remark: "Actual HTTP" }); roleId = String(role.body.data.id);
        const grant = await api().put(`/api/role/${roleId}/perms`).set("Authorization", ownerToken).send({ menuCodes: ["platform:i18n:read"] }); expect(grant.body).toMatchObject({ code: 200 });
        const bind = await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, roleIds: [roleId] }); expect(bind.body).toMatchObject({ code: 200 });
        expect((await api().get(`/api/user/${targetId}/role`).set("Authorization", ownerToken)).body.data.map(String)).toEqual([roleId]);
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, fullName: "Edited target", email: "", phoneNum: "" })).body.code).toBe(200);
        expect((await api().get("/api/user/me").set("Authorization", targetToken)).body.data.perms).toContain("platform:i18n:read");
        const list = (await api().get("/api/user/list?account=lifecycle_target").set("Authorization", ownerToken)).body.data.list;
        expect(list[0].roles.map(role => String(role.id))).toEqual([roleId]);
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, roleIds: [] })).body.code).toBe(200);
        expect((await api().get("/api/user/me").set("Authorization", targetToken)).body.data.perms).toEqual([]);
    });
    it("missing targets/roles and unsafe status routes cannot write, contact uniqueness is enforced", async () => {
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, roleIds: ["999999"] })).status).toBe(400);
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: "999999", fullName: "Missing" })).body.code).not.toBe(200);
        const edited = await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, status: 0, fullName: "Still active" }); expect(edited.body).toMatchObject({ code: 200 });
        expect((await connection.getRepository(UserEntity).findOne(targetId)).status).toBe(1);
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: targetId, email: "taken@example.test" })).body.code).toBe(200);
        expect((await api().post("/api/register").set("Authorization", ownerToken).send({ account: "duplicate_contact", password, email: "taken@example.test" })).body.code).not.toBe(200);
        const manager = await connection.getRepository(UserEntity).findOne({ account: "lifecycle_manager" });
        expect((await api().put("/api/user").set("Authorization", ownerToken).send({ id: String(manager.id), email: "taken@example.test" })).status).toBe(400);
        const role = await api().post("/api/role").set("Authorization", ownerToken).send({ name: "Lifecycle operator" });
        await api().put(`/api/role/${role.body.data.id}/perms`).set("Authorization", ownerToken).send({ menuCodes: ["platform:user:read", "platform:user:write"] });
        await api().put("/api/user").set("Authorization", ownerToken).send({ id: String(manager.id), roleIds: [String(role.body.data.id)] });
        managerToken = (await login(manager.account)).body.data.accessToken;
    });
    it("role searches use names and pagination stays effective under the production whitelist", async () => {
        const search = await api().get("/api/role/list?name=Lifecycle%20reader").set("Authorization", ownerToken); expect(search.body.data.total).toBe(1); expect(String(search.body.data.list[0].id)).toBe(roleId);
        const first = await api().get("/api/role/list?page=1&size=1").set("Authorization", ownerToken);
        const second = await api().get("/api/role/list?page=2&size=1").set("Authorization", ownerToken);
        expect(first.body.data.list).toHaveLength(1); expect(second.body.data.list).toHaveLength(1); expect(String(first.body.data.list[0].id) === String(second.body.data.list[0].id)).toBe(false);
    });
    it("the actual actor cannot delete/disable/reset self or mutate the super administrator", async () => {
        expect((await api().delete(`/api/user/${ownerId}`).set("Authorization", ownerToken)).status).toBe(403);
        expect((await api().put("/api/user/status/change").set("Authorization", ownerToken).send({ id: ownerId, status: 0 })).body.code).not.toBe(200);
        expect((await api().put(`/api/user/password/reset/${ownerId}`).set("Authorization", ownerToken)).status).toBe(403);
        for (const path of [`/api/user/${ownerId}`, `/api/user/password/reset/${ownerId}`]) {
            const result = path.includes("password") ? await api().put(path).set("Authorization", managerToken) : await api().delete(path).set("Authorization", managerToken); expect(result.status).toBe(403);
        }
        expect((await api().put("/api/user").set("Authorization", managerToken).send({ id: ownerId, fullName: "Attacker" })).status).toBe(403);
    });
    it("disable rejects access and reenable does not resurrect old administrator JWTs", async () => {
        expect((await api().put("/api/user/status/change").set("Authorization", ownerToken).send({ id: targetId, status: 0 })).body.code).toBe(200);
        const disabled = (await api().get("/api/user/list?status=0").set("Authorization", ownerToken)).body.data.list; expect(disabled.map(row => String(row.id))).toContain(targetId); expect(disabled.every(row => row.status === 0)).toBe(true);
        expect((await api().get("/api/user/me").set("Authorization", targetToken)).status).toBe(401); expect((await login("lifecycle_target")).body.code).not.toBe(200);
        expect((await api().put("/api/user/status/change").set("Authorization", ownerToken).send({ id: targetId, status: 1 })).body.code).toBe(200);
        expect(await users.verifyToken(targetToken)).toBeNull(); targetToken = (await login("lifecycle_target")).body.data.accessToken; expect(typeof targetToken).toBe("string");
    });
    it("random temporary resets revoke old identities, allow exact login, and never enter operation logs", async () => {
        const result = await api().put(`/api/user/password/reset/${targetId}`).set("Authorization", managerToken); expect(result.body.code).toBe(200);
        temporaryPassword = result.body.data.temporaryPassword; expect(typeof temporaryPassword === "string" && /^[A-Za-z0-9_-]{32}$/.test(temporaryPassword)).toBe(true);
        expect(await users.verifyToken(targetToken)).toBeNull(); expect((await login("lifecycle_target")).body.code).not.toBe(200);
        targetToken = (await login("lifecycle_target", temporaryPassword)).body.data.accessToken; expect(typeof targetToken).toBe("string");
        await new Promise(resolve => setImmediate(resolve));
        const logs = await connection.getRepository(OperationLogEntity).find({ where: { action: "reset_password" } }); expect(logs.length).toBeGreaterThan(0); expect(JSON.stringify(logs).includes(temporaryPassword)).toBe(false); expect(logs.every(log => !log.afterData)).toBe(true);
    });
    it("deleting a user invalidates login and protected access without touching the owner", async () => {
        expect((await api().delete(`/api/user/${targetId}`).set("Authorization", ownerToken)).body.code).toBe(200);
        expect((await api().get("/api/user/me").set("Authorization", targetToken)).status).toBe(401); expect((await login("lifecycle_target", temporaryPassword)).body.code).not.toBe(200);
        expect((await api().get("/api/user/me").set("Authorization", ownerToken)).status).toBe(200);
    });
});
