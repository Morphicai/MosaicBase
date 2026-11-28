import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { contentHttp } from "../../shared/testing/content-http";
import { randomUUID, randomBytes, createHmac } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import { rmSync } from "fs";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";

const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("content publication and media HTTP boundary", () => {
    let app: INestApplication, authorization: string, editorAuthorization: string, readerAuthorization: string, actorId: string;
    const file = join(tmpdir(), `morphix-content-${randomUUID()}.sqlite`);
    const keys = ["DATABASE_PROVIDER", "SQLITE_DATABASE_PATH", "NODE_ENV", "TEST_MODE", "CACHE_PROVIDER", "STORAGE_PROVIDER", "STORAGE_DATA_DIR", "MOSAIC_PREVIEW_SECRET", "JWT_SECRET", "AUTH_SECRET_ENCRYPTION_KEY", "BACKUP_ENCRYPTION_SECRET"];
    const previous = Object.fromEntries(keys.map(key => [key, process.env[key]]));
    beforeAll(async () => {
        Object.assign(process.env, { DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: file, NODE_ENV: "e2e", TEST_MODE: "true", CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: storageTestRoot, MOSAIC_PREVIEW_SECRET: randomBytes(32).toString("hex"), JWT_SECRET: randomBytes(32).toString("hex"), AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"), BACKUP_ENCRYPTION_SECRET: randomBytes(32).toString("hex") });
        const { AppModule } = require("../../app.module");
        const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
        await module.get(Connection).runMigrations({ transaction: "each" });
        app = module.createNestApplication(); app.setGlobalPrefix("api");
        app.useGlobalPipes(new ValidationPipe({ transform: true })); await app.init();
        await request(app.getHttpServer()).post("/api/setup/initialize").send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD }).expect(201);
        // Captcha bypass is confined to this disposable NODE_ENV=e2e app.
        const login = await request(app.getHttpServer()).post("/api/login").send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD,  }).expect(201);
        authorization = login.body.data.accessToken;
        actorId = String((await request(app.getHttpServer()).get("/api/user/me").set("Authorization", authorization).expect(200)).body.data.id);
        const createUser = async (account: string, perms: string[]) => {
            const password = randomBytes(24).toString("base64url");
            const role = await request(app.getHttpServer()).post("/api/role").set("Authorization", authorization).send({ name: account }).expect(201);
            await request(app.getHttpServer()).put(`/api/role/${role.body.data.id}/perms`).set("Authorization", authorization).send({ menuCodes: perms }).expect(200);
            const user = await request(app.getHttpServer()).post("/api/register").set("Authorization", authorization).send({ account, password }).expect(201);
            await request(app.getHttpServer()).put("/api/user").set("Authorization", authorization).send({ id: String(user.body.data.id), roleIds: [String(role.body.data.id)] }).expect(200);
            return (await request(app.getHttpServer()).post("/api/login").send({ account, password }).expect(201)).body.data.accessToken;
        };
        editorAuthorization = await createUser("content-editor", ["platform:content:read", "platform:content:write"]);
        readerAuthorization = await createUser("content-reader", ["platform:content:read"]);
    }, 90000);
    afterAll(async () => { await app?.close(); require("node:fs").rmSync(storageTestRoot, { recursive: true, force: true }); for (const key of keys) { if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key]; } for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(file + suffix, { force: true }); }, 30000);
    const http = () => contentHttp(app.getHttpServer());
    const command = (expectedRevision: number) => ({ commandId: randomUUID(), expectedRevision });
    const signSnapshot = (articleId: number, versionId: number, language: string) => {
        const json = JSON.stringify({ aud: "article-preview", actorId, articleId: String(articleId), versionId, language, expiresAt: Date.now() + 60000 });
        return Buffer.from(json).toString("base64url") + "." + createHmac("sha256", process.env.MOSAIC_PREVIEW_SECRET).update(json).digest("base64url");
    };

    it("two actual users cannot publish or overwrite another user's interleaved draft; preview stays on the signed snapshot", async () => {
        const raw = request(app.getHttpServer());
        const original = (await raw.post("/api/article").set("Authorization", authorization).send({ commandId: randomUUID(), title: "Two users", slug: "two-users", categoryId: 1, content: "<p>v1</p>" }).expect(201)).body.data;
        const save = { ...command(original.editRevision), content: "<p>A v2</p>" };
        const a = (await raw.put(`/api/article/${original.id}`).set("Authorization", authorization).send(save).expect(200)).body.data;
        const token = signSnapshot(original.id, a.versionId, original.language);
        const b = (await raw.put(`/api/article/${original.id}`).set("Authorization", editorAuthorization).send({ ...command(a.editRevision), content: "<p>B v3</p>" }).expect(200)).body.data;
        const conflict = await raw.post(`/api/article/${original.id}/publish`).set("Authorization", authorization).send({ ...command(a.editRevision), versionId: a.versionId }).expect(409);
        expect(JSON.stringify(conflict.body)).toContain("CONTENT_REVISION_CONFLICT");
        await raw.get(`/api/public/articles/${original.id}`).expect(404);
        const preview = await raw.get(`/api/public/articles/preview/${original.id}`).query({ token }).expect(200);
        expect(preview.body.data.content).toBe("<p>A v2</p>");
        await raw.get(`/api/public/articles/preview/${original.id}`).query({ token, language: original.language === "en-US" ? "zh-CN" : "en-US" }).expect(401);
        await raw.get(`/api/public/articles/preview/${original.id + 1}`).query({ token }).expect(401);
        const replay = await raw.put(`/api/article/${original.id}`).set("Authorization", authorization).send(save).expect(200);
        expect(replay.body.data).toEqual(a);
        await raw.put(`/api/article/${original.id}`).set("Authorization", editorAuthorization).send(save).expect(409);
        await raw.put(`/api/article/${original.id}`).set("Authorization", readerAuthorization).send(save).expect(403);
        await raw.post(`/api/article/${original.id}/publish`).set("Authorization", readerAuthorization).send({ ...command(b.editRevision), versionId: b.versionId }).expect(403);
        await raw.post(`/api/article/${original.id}/publish`).set("Authorization", editorAuthorization).send({ ...command(b.editRevision), versionId: b.versionId }).expect(201);
        expect((await raw.get(`/api/public/articles/${original.id}`).expect(200)).body.data.content).toBe("<p>B v3</p>");
        const history = (await raw.get(`/api/article/${original.id}/version`).set("Authorization", authorization).expect(200)).body.data;
        expect(history).toHaveLength(3);
    });

    it("requires explicit schedule intent and reports a removed preview snapshot instead of another draft", async () => {
        const raw = request(app.getHttpServer());
        const one = (await http().post("/api/article").set("Authorization", authorization).send({ title: "Removed preview", slug: "removed-preview", categoryId: 1, content: "<p>old snapshot</p>" }).expect(201)).body.data;
        await raw.put(`/api/article/${one.id}/schedule`).set("Authorization", authorization).send(command(one.editRevision)).expect(400);
        const two = (await raw.put(`/api/article/${one.id}`).set("Authorization", authorization).send({ ...command(one.editRevision), content: "<p>new snapshot</p>" }).expect(200)).body.data;
        const token = signSnapshot(one.id, one.versionId, one.language);
        await raw.delete(`/api/article/${one.id}/version/${one.versionId}`).set("Authorization", authorization).send(command(two.editRevision)).expect(200);
        await raw.get(`/api/public/articles/preview/${one.id}`).query({ token }).expect(410);
        expect((await raw.get(`/api/article/${one.id}`).set("Authorization", authorization).expect(200)).body.data.currentVersion.content).toBe("<p>new snapshot</p>");
    });
    it("creates and replays a snapshot-bound translation through the real permission and DTO boundary", async () => {
        const raw = request(app.getHttpServer());
        const source = (await http().post("/api/article").set("Authorization", authorization).send({ title: "Source", slug: "translation-command", categoryId: 1, language: "en-US", content: "<p>source snapshot</p>" }).expect(201)).body.data;
        await http().post("/api/article").set("Authorization", authorization).send({ title: "Slug owner", slug: "translation-command", categoryId: 1, language: "zh-CN", content: "<p>unrelated</p>" }).expect(201);
        const path = `/api/article/${source.id}/translations`, input = { commandId: randomUUID(), sourceVersionId: source.versionId, language: "zh-CN" };
        await raw.post(path).set("Authorization", readerAuthorization).send(input).expect(403);
        await raw.post(path).set("Authorization", editorAuthorization).send({ language: "zh-CN" }).expect(400);
        const created = await raw.post(path).set("Authorization", editorAuthorization).send(input).expect(201);
        expect((await raw.post(path).set("Authorization", editorAuthorization).send(input).expect(201)).body.data).toEqual(created.body.data);
        const target = (await raw.get(`/api/article/${created.body.data.id}`).set("Authorization", editorAuthorization).expect(200)).body.data;
        expect(target.slug).toBe("translation-command-zh"); expect(target.currentVersion.content).toBe("<p>source snapshot</p>");
        await raw.get(`/api/public/articles/${created.body.data.id}`).expect(404);
    });

    it("requires explicit commands and makes draft snapshots immutable over HTTP", async () => {
        await request(app.getHttpServer()).post("/api/article").set("Authorization", authorization).send({ title: "Missing command", categoryId: 1, content: "<p>body</p>" }).expect(400);
        const created = await http().post("/api/article").set("Authorization", authorization).send({ title: "Immutable", slug: "immutable-http", categoryId: 1, content: "<p>snapshot</p>" }).expect(201);
        const { id, versionId } = created.body.data;
        await http().patch(`/api/article/${id}/version/${versionId}`).set("Authorization", authorization).send({ content: "<p>mutate</p>" }).expect(404);
        const version = await http().get(`/api/article/${id}/version/${versionId}`).set("Authorization", authorization).expect(200);
        expect(version.body.data.content).toBe("<p>snapshot</p>");
    });

    it("allows editing a starter category while preserving its internal ID and protecting unique codes", async () => {
        const update = await http().put("/api/category/1").set("Authorization", authorization)
            .send({ id: 2, name: "Editorial Blog", code: "EDITORIAL-BLOG", isBuiltIn: true, config: { maxCoverImages: 4 } }).expect(200);
        expect(Number(update.body.data.id)).toBe(1);
        expect(update.body.data).toMatchObject({ name: "Editorial Blog", code: "editorial-blog", isBuiltIn: false, config: { maxCoverImages: 4, maxVersions: 10 } });
        await http().put("/api/category/2").set("Authorization", authorization).send({ code: "editorial-blog" }).expect(409);
        const created = await http().post("/api/category").set("Authorization", authorization).send({ id: 1, name: "Injected fields", code: "injected-fields", isBuiltIn: true }).expect(201);
        expect(Number(created.body.data.id) === 1).toBe(false); expect(created.body.data.isBuiltIn).toBe(false);
        await http().delete("/api/category/1").set("Authorization", authorization).expect(400);
    });

    it("keeps v1 body, slug and category public while v2 remains a draft; publish and withdrawal switch visibility", async () => {
        const category = await http().post("/api/category").set("Authorization", authorization).send({ name: "Draft category", code: "draft-category" }).expect(201);
        const created = await http().post("/api/article").set("Authorization", authorization).send({ title: "Published marker", slug: "published-marker", categoryId: 1, content: "<p>Published body</p>" }).expect(201);
        const id = created.body.data.id;
        await http().get(`/api/public/articles/${id}`).expect(404);
        await http().post(`/api/article/${id}/publish`).set("Authorization", authorization).expect(201);
        await http().put(`/api/article/${id}`).set("Authorization", authorization).send({ title: "Private draft marker", slug: "private-draft-marker", categoryId: category.body.data.id, content: '<p>Draft body</p><script>alert(1)</script><a href="javascript:alert(1)" onclick="alert(1)">safe text</a>' }).expect(200);
        const published = (await http().get(`/api/public/articles/${id}`).expect(200)).body.data;
        expect(published.status).toBe("published"); expect(published.title).toBe("Published marker"); expect(published.slug).toBe("published-marker"); expect(Number(published.category.id)).toBe(1);
        await http().get("/api/public/articles/slug/private-draft-marker").expect(404);
        const search = await http().get("/api/public/articles/search?keyword=Private%20draft%20marker").expect(200);
        expect(search.body.data.total).toBe(0);
        await http().get(`/api/article/${id}`).expect(401);
        const preview = (await http().get(`/api/article/${id}`).set("Authorization", authorization).expect(200)).body.data;
        expect(preview.currentVersion.title).toBe("Private draft marker"); expect(preview.currentVersion.content).not.toMatch(/script|onclick|javascript:/i); expect(preview.currentVersion.content).toContain("safe text");
        const sign = (articleId: string, expiresAt = Date.now() + 60000) => { const value = JSON.stringify({ aud: "article-preview", actorId, articleId, versionId: Number(preview.currentVersionId), language: preview.language, expiresAt }); return Buffer.from(value).toString("base64url") + "." + createHmac("sha256", process.env.MOSAIC_PREVIEW_SECRET).update(value).digest("base64url"); };
        const valid = sign(String(id));
        const missing = await http().get(`/api/public/articles/preview/${id}`);
        const wrong = await http().get(`/api/public/articles/preview/${id}`).query({ token: sign("999999") });
        const expired = await http().get(`/api/public/articles/preview/${id}`).query({ token: sign(String(id), Date.now() - 1000) });
        expect({ missing: missing.status, wrong: wrong.status, expired: expired.status }).toEqual({ missing: 401, wrong: 401, expired: 401 });
        const authorizedPreview = (await http().get(`/api/public/articles/preview/${id}`).query({ token: valid }).expect(200)).body.data;
        expect(authorizedPreview.title).toBe("Private draft marker"); expect(authorizedPreview.slug).toBe("private-draft-marker"); expect(Number(authorizedPreview.category.id)).toBe(category.body.data.id); expect(authorizedPreview.status).toBe("draft");
        await http().post(`/api/article/${id}/publish`).set("Authorization", authorization).expect(201);
        await http().get("/api/public/articles/slug/published-marker").expect(404);
        expect((await http().get("/api/public/articles/slug/private-draft-marker").expect(200)).body.data.title).toBe("Private draft marker");
        await http().post(`/api/article/${id}/archive`).set("Authorization", authorization).expect(201);
        await http().get(`/api/public/articles/${id}`).expect(404);
        const archived = (await http().get(`/api/article/${id}`).set("Authorization", authorization)).body.data;
        await http().patch(`/api/article/${id}/version/${archived.publishedVersionId}`).set("Authorization", authorization).send({ content: "<p>Attempt to mutate published history</p>" }).expect(404);
    });

    it("returns conflicts for occupied slugs without replacing an article", async () => {
        const body = { title: "Slug owner", slug: "unique-owner", categoryId: 1, content: "<p>Owner</p>" };
        await http().post("/api/article").set("Authorization", authorization).send(body).expect(201);
        await http().post("/api/article").set("Authorization", authorization).send(body).expect(409);
    });

    it("denies anonymous private and unknown files; registered owner can read private uploads", async () => {
        const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=", "base64");
        const uploaded = await http().post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "article-image").set("Authorization", authorization).field("business", "article-content").field("needThumbnail", "false").attach("file", png, { filename: "private.png", contentType: "image/png" }).expect(200);
        const media = uploaded.body.data[0];
        expect(media.accessType).toBe("private"); expect(media.thumbnail_url).toBe("");
        await http().get(`/api/proxy/file/${encodeURIComponent(media.fileKey)}`).expect(403);
        await http().get("/api/proxy/file/production%2Fpublic%2Fbackup%2Funknown.png").expect(404);
        await http().get(`/api/files/${media.id}/content`).expect(401);
        const read = await http().get(`/api/files/${media.id}/content`).set("Authorization", authorization).expect(200);
        expect(read.headers["cache-control"]).toContain("no-store"); expect(read.body).toEqual(png);
    });

    it("rejects executable files and forged images, and refuses deletion of referenced public media", async () => {
        await http().post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "article-image").set("Authorization", authorization).field("business", "article-content").field("accessType", "public").attach("file", Buffer.from('<svg onload="alert(1)"></svg>'), { filename: "active.svg", contentType: "image/svg+xml" }).expect(400);
        await http().post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "article-image").set("Authorization", authorization).field("business", "article-content").attach("file", Buffer.from("not an image"), { filename: "fake.png", contentType: "image/png" }).expect(400);
        await http().post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "article-image").set("Authorization", authorization).field("business", "article-content").attach("file", Buffer.alloc(10 * 1024 * 1024 + 1), { filename: "oversize.png", contentType: "image/png" }).expect(413);
        const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=", "base64");
        const upload = await http().post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "article-image").set("Authorization", authorization).field("business", "article-content").field("accessType", "public").attach("file", png, { filename: "public.png", contentType: "image/png" }).expect(200);
        const media = upload.body.data[0];
        expect(media.accessType).toBe("public");
        await http().post("/api/article").set("Authorization", authorization).send({ title: "References", slug: "references", categoryId: 1, content: `<p><img src="/api/proxy/file/${encodeURIComponent(media.fileKey)}" /></p>` }).expect(201);
        await http().delete(`/api/files/${media.id}`).set("Authorization", authorization).expect(409);
    });
});
