import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { mkdtempSync, realpathSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { randomBytes } from "crypto";

describe("managed translation HTTP authority and confirmation", () => {
    let app: INestApplication, admin: string, writer: string, reader: string;
    const directory = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-config-http-")));
    const keys = ["DATABASE_PROVIDER", "SQLITE_DATABASE_PATH", "NODE_ENV", "TEST_MODE", "CACHE_PROVIDER", "STORAGE_PROVIDER", "STORAGE_DATA_DIR", "MOSAIC_PREVIEW_SECRET", "JWT_SECRET", "AUTH_SECRET_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_SECRET"];
    const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    beforeAll(async () => {
        Object.assign(process.env, { DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: join(directory, "owned.sqlite"), NODE_ENV: "e2e", TEST_MODE: "true", CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: directory,
            MOSAIC_PREVIEW_SECRET: randomBytes(32).toString("hex"), JWT_SECRET: randomBytes(32).toString("hex"), AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"), BACKUP_ENCRYPTION_SECRET: randomBytes(32).toString("hex") });
        const { AppModule } = require("../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        await module.get(Connection).runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.useLogger(false); app.setGlobalPrefix("api"); app.useGlobalPipes(new ValidationPipe({ transform: true })); await app.listen(0, "127.0.0.1");
        const password = randomBytes(24).toString("base64url");
        await request(app.getHttpServer()).post("/api/setup/initialize").send({ account: "config-admin", password }).expect(201);
        admin = (await request(app.getHttpServer()).post("/api/login").send({ account: "config-admin", password }).expect(201)).body.data.accessToken;
        const user = async (account: string, perms: string[]) => {
            const role = (await request(app.getHttpServer()).post("/api/role").set("Authorization", admin).send({ name: account }).expect(201)).body.data;
            await request(app.getHttpServer()).put(`/api/role/${role.id}/perms`).set("Authorization", admin).send({ menuCodes: perms }).expect(200);
            const created = (await request(app.getHttpServer()).post("/api/register").set("Authorization", admin).send({ account, password }).expect(201)).body.data;
            await request(app.getHttpServer()).put("/api/user").set("Authorization", admin).send({ id: String(created.id), roleIds: [String(role.id)] }).expect(200);
            return (await request(app.getHttpServer()).post("/api/login").send({ account, password }).expect(201)).body.data.accessToken;
        };
        writer = await user("config-writer", ["platform:i18n:read", "platform:i18n:write"]);
        reader = await user("config-reader", ["platform:i18n:read"]);
    }, 90000);
    afterAll(async () => { await app?.close(); rmSync(directory, { recursive: true, force: true }); for (const [key, value] of Object.entries(original)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; } });
    const api = () => request(app.getHttpServer());
    const entry = (namespace: string, key = "search") => ({ namespace, key, translations: { "zh-CN": "搜索", "en-US": "Search" } });
    const input = (namespace: string) => ({ namespace, mode: "replace", entries: { search: { translations: { "zh-CN": "新搜索", "ja-JP": "検索" } } } });
    const confirmation = (file: ReturnType<typeof input>, preview: any) => ({ ...file, expectedNamespaceRevision: preview.expectedNamespaceRevision, previewDigest: preview.previewDigest, previewToken: preview.previewToken });

    it("returns row revisions, refuses stale/missing revisions and rejects spoofed create identity", async () => {
        const row = (await api().post("/api/system/i18n/entries").set("Authorization", writer).send(entry("http-entry")).expect(201)).body.data;
        expect(row.rowRevision).toBe(1);
        await api().post("/api/system/i18n/entries").set("Authorization", writer).send({ ...entry("spoofed-entry"), id: row.id }).expect(400);
        await api().put(`/api/system/i18n/entries/${row.id}`).set("Authorization", writer).send({ translations: { "zh-CN": "No baseline" } }).expect(400);
        const saved = (await api().put(`/api/system/i18n/entries/${row.id}`).set("Authorization", writer).send({ expectedRevision: row.rowRevision, translations: { "zh-CN": "搜索", "en-US": "Updated" } }).expect(200)).body.data;
        await api().delete(`/api/system/i18n/entries/${row.id}`).set("Authorization", writer).send({ expectedRevision: row.rowRevision }).expect(409);
        const read = (await api().get(`/api/system/i18n/entries/${row.id}`).set("Authorization", reader).expect(200)).body.data;
        expect(read.translations["en-US"]).toBe("Updated"); expect(read.rowRevision).toBe(saved.rowRevision);
        const publicValue = (await api().get("/api/i18n/http-entry?locale=en-US").expect(200)).body.data;
        expect(publicValue.messages.search).toBe("Updated"); expect(publicValue.rowRevision).toBeUndefined();
    });
    it("checks actual read/write authority before issuing or committing a preview", async () => {
        const file = input("http-authority");
        await api().post("/api/system/i18n/import/preview").send(file).expect(401);
        await api().post("/api/system/i18n/import/preview").set("Authorization", reader).send(file).expect(403);
        const preview = (await api().post("/api/system/i18n/import/preview").set("Authorization", writer).send(file).expect(201)).body.data;
        await api().post("/api/system/i18n/import").set("Authorization", reader).send(confirmation(file, preview)).expect(403);
        await api().post("/api/system/i18n/import").set("Authorization", admin).send(confirmation(file, preview)).expect(403);
        await api().post("/api/system/i18n/import").set("Authorization", writer).send(file).expect(400);
        const committed = await api().post("/api/system/i18n/import").set("Authorization", writer).send(confirmation(file, preview)).expect(201);
        expect(committed.body.data.created).toBe(1);
    });
    it("shows removed languages and rejects altered/stale namespace input without partial writes", async () => {
        await api().post("/api/system/i18n/entries").set("Authorization", writer).send(entry("http-import")).expect(201);
        const file = input("http-import"), preview = (await api().post("/api/system/i18n/import/preview").set("Authorization", writer).send(file).expect(201)).body.data;
        expect(preview.changes[0].locales).toEqual(expect.arrayContaining([{ locale: "en-US", before: "Search", after: null, kind: "removed" }]));
        await api().post("/api/system/i18n/import").set("Authorization", writer).send({ ...confirmation(file, preview), mode: "merge" }).expect(409);
        await api().post("/api/system/i18n/entries").set("Authorization", writer).send(entry("http-import", "other")).expect(201);
        await api().post("/api/system/i18n/import").set("Authorization", writer).send(confirmation(file, preview)).expect(409);
        expect((await api().get("/api/i18n/http-import?locale=en-US").expect(200)).body.data.messages.search).toBe("Search");
        const fresh = (await api().post("/api/system/i18n/import/preview").set("Authorization", writer).send(file).expect(201)).body.data;
        await api().post("/api/system/i18n/import").set("Authorization", writer).send(confirmation(file, fresh)).expect(201);
        expect((await api().get("/api/i18n/http-import?locale=ja-JP").expect(200)).body.data.messages.search).toBe("検索");
    });
    it("roundtrips valid dictionary keys that are also JavaScript property names", async () => {
        await api().post("/api/system/i18n/entries").set("Authorization", writer).send(entry("http-dictionary", "constructor")).expect(201);
        const file = { namespace: "http-dictionary", mode: "replace", entries: { constructor: { translations: { "zh-CN": "Updated constructor" } } } };
        const preview = (await api().post("/api/system/i18n/import/preview").set("Authorization", writer).send(file).expect(201)).body.data;
        expect(preview.updated).toBe(1); expect(preview.changes[0].key).toBe("constructor");
        await api().post("/api/system/i18n/import").set("Authorization", writer).send({ ...file, expectedNamespaceRevision: preview.expectedNamespaceRevision, previewDigest: preview.previewDigest, previewToken: preview.previewToken }).expect(201);
        const messages = (await api().get("/api/i18n/http-dictionary?locale=zh-CN").expect(200)).body.data.messages;
        expect(messages.constructor).toBe("Updated constructor");
    });
    it("binds translation tools to the actual entry identity across deletion/recreation", async () => {
        const created = (await api().post("/api/system/i18n/entries").set("Authorization", writer).send({ namespace: "http-tool", key: "word", translations: { "zh-CN": "Old source" } }).expect(201)).body.data;
        const missing = (await api().get("/api/system/i18n/missing?namespace=http-tool&locale=en-US").set("Authorization", writer).expect(200)).body.data[0];
        expect(missing.entryId).toBe(String(created.id));
        await api().delete(`/api/system/i18n/entries/${created.id}`).set("Authorization", writer).send({ expectedRevision: created.rowRevision }).expect(200);
        const replacement = (await api().post("/api/system/i18n/entries").set("Authorization", writer).send({ namespace: "http-tool", key: "word", translations: { "zh-CN": "New source" } }).expect(201)).body.data;
        const write = { entryId: missing.entryId, namespace: "http-tool", key: "word", locale: "en-US", text: "Stale translation", expectedRevision: missing.rowRevision };
        await api().put("/api/system/i18n/translation").set("Authorization", writer).send(write).expect(404);
        await api().put("/api/system/i18n/translation").set("Authorization", reader).send({ ...write, entryId: String(replacement.id) }).expect(403);
        await api().put("/api/system/i18n/translation").set("Authorization", writer).send({ ...write, entryId: String(replacement.id), text: "Fresh translation" }).expect(200);
        expect((await api().get("/api/i18n/http-tool?locale=en-US").expect(200)).body.data.messages.word).toBe("Fresh translation");
    });
});
