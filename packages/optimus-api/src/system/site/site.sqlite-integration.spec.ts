import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { randomUUID } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import { rmSync } from "fs";

describe("public site settings HTTP boundary", () => {
    let app: INestApplication, authorization: string;
    const path = join(tmpdir(), `morphix-site-${randomUUID()}.sqlite`);
    const envKeys = [
        "DATABASE_PROVIDER",
        "SQLITE_DATABASE_PATH",
        "NODE_ENV",
        "TEST_MODE",
        "BYPASS_CAPTCHA",
        "CACHE_PROVIDER",
        "STORAGE_PROVIDER",
    ];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    beforeAll(async () => {
        Object.assign(process.env, {
            DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: path,
            NODE_ENV: "e2e",
            TEST_MODE: "true",
            BYPASS_CAPTCHA: "true",
            CACHE_PROVIDER: "memory",
            STORAGE_PROVIDER: "memory",
        });
        const { AppModule } = require("../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        await module.get(Connection).runMigrations({ transaction: "each" });
        app = module.createNestApplication();
        app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ transform: true }));
        await app.init();
        await request(app.getHttpServer())
            .post("/api/setup/initialize")
            .send({ account: "siteadmin", password: "integration-test-password", siteName: "First site" })
            .expect(201);
        const login = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: "siteadmin",
                password: "integration-test-password",
                captchaId: "test",
                verifyCode: "1234",
            })
            .expect(201);
        authorization = login.body.data.accessToken;
    }, 90000);
    afterAll(async () => {
        await app?.close();
        for (const key of envKeys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(path + suffix, { force: true });
    }, 30000);
    const http = () => request(app.getHttpServer());
    it("Setup writes the actual site name; anonymous data excludes owner and metadata", async () => {
        const result = (await http().get("/api/public/site").expect(200)).body.data;
        expect(result.name).toBe("First site");
        expect(result).not.toHaveProperty("updatedBy");
        expect(result).not.toHaveProperty("updatedAt");
        expect(await app.get(Connection).getRepository("op_sys_document").count()).toBe(0);
        expect(await app.get(Connection).getRepository("op_sys_document_perm").count()).toBe(0);
    });
    it("rejects anonymous writes, unknown secret fields and unsafe URLs without changing stored data", async () => {
        const config = (await http().get("/api/public/site")).body.data;
        await http().put("/api/site").send(config).expect(401);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, secretKey: "must-not-persist" })
            .expect(400);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, navigation: [{ label: "Unsafe", href: "javascript:alert(1)" }] })
            .expect(400);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, publicUrl: "https://credential:password@example.com" })
            .expect(400);
        expect((await http().get("/api/public/site")).body.data.name).toBe(config.name);
    });
    it("saves one typed public configuration and protects referenced media from deletion", async () => {
        const bytes = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=",
            "base64",
        );
        const upload = await http()
            .post("/api/files/upload")
            .set("Authorization", authorization)
            .field("business", "site")
            .field("accessType", "public")
            .attach("file", bytes, { filename: "logo.png", contentType: "image/png" })
            .expect(200);
        const file = upload.body.data[0];
        const config = (await http().get("/api/public/site")).body.data;
        const changed = {
            ...config,
            name: "Changed site",
            publicUrl: "https://example.test",
            logoUrl: "/api/proxy/file/" + encodeURIComponent(file.fileKey),
        };
        await http().put("/api/site").set("Authorization", authorization).send(changed).expect(200);
        expect((await http().get("/api/public/site")).body.data).toEqual(changed);
        await http()
            .delete("/api/files/" + file.id)
            .set("Authorization", authorization)
            .expect(409);
        const privateUpload = await http()
            .post("/api/files/upload")
            .set("Authorization", authorization)
            .field("business", "site")
            .attach("file", bytes, { filename: "private.png", contentType: "image/png" })
            .expect(200);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...changed, logoUrl: "/api/proxy/file/" + encodeURIComponent(privateUpload.body.data[0].fileKey) })
            .expect(400);
    });
});
