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
import { UserService } from "../user.service";

const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("personal account and credential lifecycle on actual SQLite", () => {
    let app: any, connection: Connection, users: UserService, member: UserEntity, ownerToken: string, memberToken: string, temporary: string;
    const original = { ...process.env };
    const password = "fixture-initial-password";
    const api = () => request(app.getHttpServer());
    beforeAll(async () => {
        temporary = mkdtempSync(join(tmpdir(), "mosaic-personal-"));
        Object.assign(process.env, { NODE_ENV: "e2e", TEST_MODE: "true", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: join(temporary, "db.sqlite"), CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: storageTestRoot, JWT_SECRET: randomBytes(32).toString("hex"), AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64") });
        const { AppModule } = require("../../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        connection = module.get(Connection); users = module.get(UserService);
        await connection.runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true })); await app.init();
        const setup = await api().post("/api/setup/initialize").send({ account: "workspace_owner", password }); expect(setup.status).toBe(201);
        const salt = await genSalt();
        member = await connection.getRepository(UserEntity).save({ account: "workspace_member", fullName: "Member", email: "member@example.test", phoneNum: "", avatar: "", password: await hash(password, salt), salt, status: 1, isDeleted: 1, type: 1 });
        const owner = await api().post("/api/login").send({ account: "workspace_owner", password,  });
        const login = await api().post("/api/login").send({ account: member.account, password,  });
        ownerToken = owner.body.data.accessToken; memberToken = login.body.data.accessToken;
        expect(typeof ownerToken).toBe("string"); expect(typeof memberToken).toBe("string");
        expect(login.body.data.user).not.toHaveProperty("credentialVersion");
    }, 60000);
    afterAll(async () => {
        if (app) await app.close();
            require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true });
        for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key];
        Object.assign(process.env, original); if (temporary) rmSync(temporary, { recursive: true, force: true });
    });
    it("a member without user-management grants edits only their own safe profile", async () => {
        const owner = await api().get("/api/user/me").set("Authorization", ownerToken);
        const result = await api().put("/api/user/me").set("Authorization", memberToken).send({ fullName: "Updated member", email: "", phoneNum: "+44 12345678" });
        expect(result.status).toBe(200); expect(result.body.code).toBe(200);
        const me = await api().get("/api/user/me").set("Authorization", memberToken);
        expect(me.body.data).toMatchObject({ account: member.account, fullName: "Updated member", email: "", phoneNum: "+44 12345678", type: 1, perms: [] });
        for (const key of ["salt", "password", "credentialVersion", "mustChangePassword", "temporaryPasswordExpiresAt"]) expect(me.body.data).not.toHaveProperty(key);
        const unchanged = await api().get("/api/user/me").set("Authorization", ownerToken); expect(unchanged.body.data).toEqual(owner.body.data);
        expect((await api().get("/api/user/list").set("Authorization", memberToken)).status).toBe(403);
    });
    it("raw subject, role and credential fields cannot pass the self-service boundary", async () => {
        for (const extra of [{ id: "1" }, { roleIds: ["1"] }, { type: 0 }, { credentialVersion: 10 }, { password: "attacker-password" }]) {
            const result = await api().put("/api/user/me").set("Authorization", memberToken).send({ fullName: "Attack", ...extra }); expect(result.status).toBe(400);
        }
        const user = await connection.getRepository(UserEntity).findOne(member.id); expect(user.fullName).toBe("Updated member"); expect(user.credentialVersion).toBe(0);
    });
    it("wrong current passwords and short new passwords do not change credentials", async () => {
        const wrong = await api().post("/api/changePassword").set("Authorization", memberToken).send({ password: "wrong", newPassword: "new-valid-password" }); expect(wrong.body.code).toBe(200002);
        const short = await api().post("/api/changePassword").set("Authorization", memberToken).send({ password, newPassword: "short" }); expect(short.status).toBe(400);
        expect(await users.verifyToken(memberToken)).not.toBeNull();
    });
    it("changing a password revokes master and child identities and never returns credential fields", async () => {
        const { token: child } = await users.mintEmbedToken(await users.verifyToken(memberToken), { ownerKey: "audit-demo", serviceKey: "audit-demo", scope: "audit-demo" });
        expect(await users.verifyToken(child)).not.toBeNull();
        const changed = await api().post("/api/changePassword").set("Authorization", memberToken).send({ password, newPassword: "  new-valid-password  " });
        expect(changed.status).toBe(200); expect(changed.body.code).toBe(200); expect(changed.body.data).toBeNull();
        expect(await users.verifyToken(memberToken)).toBeNull(); expect(await users.verifyToken(child)).toBeNull();
        expect((await api().get("/api/user/me").set("Authorization", memberToken)).status).toBe(401);
        const introspect = await api().post("/api/auth/introspect").send({ token: memberToken.replace(/^Bearer /, ""), type: "admin" }); expect(introspect.body.data.active).toBe(false);
        const old = await api().post("/api/login").send({ account: member.account, password,  }); expect(old.body.code).toBe(200002);
        const login = await api().post("/api/login").send({ account: member.account, password: "  new-valid-password  ",  }); expect(login.body.code).toBe(200);
        expect(await users.verifyToken(login.body.data.accessToken)).toMatchObject({ credentialVersion: 1 });
        expect(await users.verifyToken(ownerToken)).not.toBeNull();
    });
});
