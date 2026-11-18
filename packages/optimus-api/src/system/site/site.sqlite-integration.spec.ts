import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { randomUUID } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import { rmSync } from "fs";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";
import { SiteService } from "./site.service";

const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("public site settings HTTP boundary", () => {
    let app: INestApplication, authorization: string;
    const path = join(tmpdir(), `morphix-site-${randomUUID()}.sqlite`);
    const envKeys = [
        "DATABASE_PROVIDER",
        "SQLITE_DATABASE_PATH",
        "NODE_ENV",
        "TEST_MODE",
        "CACHE_PROVIDER",
        "MOSAIC_PORTAL_PUBLIC_URL",
        "STORAGE_PROVIDER", "STORAGE_DATA_DIR",
    ];
    const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
    beforeAll(async () => {
        Object.assign(process.env, {
            DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: path,
            NODE_ENV: "e2e",
            TEST_MODE: "true",
            CACHE_PROVIDER: "memory",
            MOSAIC_PORTAL_PUBLIC_URL: "https://portal.test",
            STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: storageTestRoot,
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
            .send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD, siteName: "First site" })
            .expect(201);
        const login = await request(app.getHttpServer())
            .post("/api/login")
            .send({
                account: TEST_ADMIN_ACCOUNT,
                password: TEST_ADMIN_PASSWORD,
            })
            .expect(201);
        authorization = login.body.data.accessToken;
    }, 90000);
    afterAll(async () => {
        await app?.close(); require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true });
        for (const key of envKeys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(path + suffix, { force: true });
    }, 30000);
    const http = () => request(app.getHttpServer());
    const stored = async () => (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
    const save = (config: unknown, expectedRevision: number) => http().put("/api/site").set("Authorization", authorization).send({ config, expectedRevision });
    it("negotiates anonymously and persists only a same-origin, enabled explicit choice", async () => {
        const path = "/api/public/locale";
        const automatic = await http().get(path).set("Accept-Language", "zh").expect("Cache-Control", "no-store").expect(200);
        expect(automatic.body.data).toEqual({ locale: "zh-CN", supportedLocales: ["en-US", "zh-CN"], fallbackLocale: "en-US", source: "browser" });
        expect(automatic.headers["set-cookie"]).toBeUndefined();
        const written = await http().put(path).set("Origin", "https://portal.test").send({ locale: "zh-CN" }).expect("Cache-Control", "no-store").expect(200);
        expect(written.body.data.source).toBe("preference");
        const cookie = written.headers["set-cookie"][0];
        expect(cookie).toMatch(/^mosaic_locale=zh-CN; Max-Age=31536000; Path=\//);
        for (const flag of ["HttpOnly", "Secure", "SameSite=Lax"]) expect(cookie).toContain("; " + flag);
        expect(cookie).not.toContain("Domain=");
        const selected = await http().get(path).set("Cookie", cookie.split(";")[0]).set("Accept-Language", "en-US").expect(200);
        expect(selected.body.data).toMatchObject({ locale: "zh-CN", source: "preference" });
        for (const [origin, locale, status] of [["https://elsewhere.test", "en-US", 403], ["https://portal.test", "de-DE", 400]] as const) {
            const refused = await http().put(path).set("Origin", origin).send({ locale }).expect(status);
            expect(refused.headers["set-cookie"]).toBeUndefined();
        }
        const languages = jest.spyOn(app.get(SiteService), "enabledLanguages").mockRejectedValueOnce(new Error("site store unavailable"));
        try {
            const unavailable = await http().put(path).set("Origin", "https://portal.test").send({ locale: "en-US" })
                .expect("Cache-Control", "no-store").expect(503);
            expect(unavailable.headers["set-cookie"]).toBeUndefined();
        } finally { languages.mockRestore(); }
    });
    it("Setup exposes managed revision while the public SDK remains flattened", async () => {
        const state = await stored(), publicSite = (await http().get("/api/public/site").expect(200)).body.data;
        expect(state.revision).toBe(1); expect(state.config.defaultLanguage).toBe("en-US"); expect(state.config.enabledLanguages).toEqual(["en-US", "zh-CN"]);
        expect(state.config.copy["en-US"].name).toBe("First site");
        expect(publicSite).toMatchObject({ name: "First site", language: "en-US", copyMissing: false });
        for (const field of ["config", "revision", "rowRevision", "copy", "defaultLanguage", "updatedBy", "updatedAt"]) expect(publicSite).not.toHaveProperty(field);
        expect(await app.get(Connection).getRepository("op_sys_document").count()).toBe(0);
        expect(await app.get(Connection).getRepository("op_sys_document_perm").count()).toBe(0);
    });
    it("resolves separate copy and explicit fallback only for an enabled language", async () => {
        expect((await http().get("/api/public/site?language=zh-CN").expect(200)).body.data.name).toBe("Mosaic Base");
        const { config, revision } = await stored();
        await save({ ...config, enabledLanguages: [...config.enabledLanguages, "ja-JP"] }, revision).expect(200);
        expect((await http().get("/api/public/site?language=ja-JP").expect(200)).body.data).toMatchObject({ name: "First site", language: "en-US", copyMissing: true });
        await http().get("/api/public/site?language=fr-FR").expect(400);
    });
    it("rejects anonymous, missing baselines, unknown fields and unsafe URLs without changing stored data", async () => {
        const state = await stored(), { config, revision } = state;
        await http().put("/api/site").send({ config, expectedRevision: revision }).expect(401);
        await http().put("/api/site").set("Authorization", authorization).send(config).expect(400);
        for (const candidate of [
            { ...config, secretKey: "must-not-persist" },
            { ...config, copy: { ...config.copy, "zh-CN": { ...config.copy["zh-CN"], navigation: [{ label: "Unsafe", href: "javascript:alert(1)" }] } } },
            { ...config, copy: { ...config.copy, "zh-CN": { ...config.copy["zh-CN"], home: { title: "x" } } } },
            { ...config, publicUrl: "https://credential:password@example.com" },
            { ...config, copy: { ...config.copy, "fr-FR": config.copy["zh-CN"] } },
        ]) await save(candidate, revision).expect(400);
        expect(await stored()).toEqual(state);
    });
    it("saves typed configuration, rejects stale updates and protects its real media reference", async () => {
        const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=", "base64");
        const upload = (accessType: string) => http().post("/api/files/upload").set("Authorization", authorization)
            .field("uploadId", randomUUID()).field("purpose", "site-brand").field("business", "site").field("accessType", accessType)
            .attach("file", bytes, { filename: "logo.png", contentType: "image/png" }).expect(200);
        const file = (await upload("public")).body.data[0], { config, revision } = await stored();
        const changed = { ...config, publicUrl: "https://example.test", logoUrl: "/api/proxy/file/" + encodeURIComponent(file.fileKey), copy: { ...config.copy, [config.defaultLanguage]: { ...config.copy[config.defaultLanguage], name: "Changed site" } } };
        const result = (await save(changed, revision).expect(200)).body.data;
        await save(config, revision).expect(409);
        expect((await http().get("/api/public/site").expect(200)).body.data).toMatchObject({ name: "Changed site", logoUrl: changed.logoUrl, publicUrl: "https://example.test" });
        await http().delete("/api/files/" + file.id).set("Authorization", authorization).expect(409);
        const privateUrl = "/api/proxy/file/" + encodeURIComponent((await upload("private")).body.data[0].fileKey);
        for (const candidate of [{ ...changed, seo: { ...changed.seo, imageUrl: privateUrl } }, { ...changed, logoUrl: privateUrl }]) await save(candidate, result.revision).expect(400);
        expect(await stored()).toEqual(result);
    });
    it("requires a real language preview before removing site copy and disabling public language access", async () => {
        const { config, revision } = await stored();
        const input = { config: { ...config, defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN"], copy: { "zh-CN": config.copy["zh-CN"] } }, expectedRevision: revision };
        await http().put("/api/site").set("Authorization", authorization).send(input).expect(409);
        await http().post("/api/site/language-impact/preview").send(input).expect(401);
        const preview = (await http().post("/api/site/language-impact/preview").set("Authorization", authorization).send(input).expect(201)).body.data;
        expect(preview.impact.removedCopyLanguages).toContain("en-US");
        await http().put("/api/site").set("Authorization", authorization).send({ ...input, confirmation: preview.confirmation }).expect(200);
        await http().get("/api/public/site?language=en-US").expect(400);
        await save(config, revision + 1).expect(200);
    });
});
