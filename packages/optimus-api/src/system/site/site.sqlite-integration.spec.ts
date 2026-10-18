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
    it("Setup writes the site name into the default language; the public read is flattened", async () => {
        const publicSite = (await http().get("/api/public/site").expect(200)).body.data;
        // 公开面是单语言扁平形状：文案在顶层，且带上实际语言。
        expect(publicSite.name).toBe("First site");
        expect(publicSite.language).toBe("en-US");
        expect(publicSite.copyMissing).toBe(false);
        expect(publicSite).not.toHaveProperty("copy");
        expect(publicSite).not.toHaveProperty("defaultLanguage");
        expect(publicSite).not.toHaveProperty("updatedBy");
        expect(publicSite).not.toHaveProperty("updatedAt");
        // 后台读的是存储形状，语言字段只在那一侧出现。
        const admin = (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
        expect(admin.defaultLanguage).toBe("en-US");
        expect(admin.enabledLanguages).toEqual(["en-US", "zh-CN"]);
        expect(admin.copy["en-US"].name).toBe("First site");
        expect(await app.get(Connection).getRepository("op_sys_document").count()).toBe(0);
        expect(await app.get(Connection).getRepository("op_sys_document_perm").count()).toBe(0);
    });
    it("serves a fallback for an enabled language without copy and rejects an undeclared one", async () => {
        // setup 只填了默认语言那一份文案；另一种语言沿用默认契约自带的可展示文案，
        // 因此不是「缺失回退」，而是各自语言自己的默认值。
        const english = (await http().get("/api/public/site?language=en-US").expect(200)).body.data;
        expect({ language: english.language, copyMissing: english.copyMissing, name: english.name }).toEqual({
            language: "en-US",
            copyMissing: false,
            name: "First site",
        });
        const chinese = (await http().get("/api/public/site?language=zh-CN").expect(200)).body.data;
        expect(chinese.name).toBe("Mosaic Base");

        // 真正没有文案的已启用语言才走回退：加一个只有默认语言文案的启用语言。
        const config = (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({
                ...config,
                enabledLanguages: ["zh-CN", "en-US", "ja-JP"],
                copy: { "zh-CN": config.copy["zh-CN"], "en-US": config.copy["en-US"] },
            })
            .expect(200);
        const fallback = (await http().get("/api/public/site?language=ja-JP").expect(200)).body.data;
        expect({ language: fallback.language, copyMissing: fallback.copyMissing, name: fallback.name }).toEqual({
            language: "en-US",
            copyMissing: true,
            name: "First site",
        });

        // 未声明的语言：400，不静默降级。
        await http().get("/api/public/site?language=fr-FR").expect(400);
        // 缺省与显式请求默认语言结果一致。只比文案字段——上一个用例往
        // `enabledLanguages` 里加过一种语言，那个列表会随用例顺序变化，
        // 与「缺省是否等于默认语言」这个问题无关。
        const implicit = (await http().get("/api/public/site").expect(200)).body.data;
        const copyOf = ({ name, description, seo, language, copyMissing }: any) => ({
            name,
            description,
            seo,
            language,
            copyMissing,
        });
        expect(copyOf(implicit)).toEqual(copyOf(english));
    });
    it("rejects anonymous writes, unknown secret fields and unsafe URLs without changing stored data", async () => {
        const config = (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
        await http().put("/api/site").send(config).expect(401);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, secretKey: "must-not-persist" })
            .expect(400);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({
                ...config,
                copy: {
                    "zh-CN": {
                        ...config.copy["zh-CN"],
                        // 瘦身后 navigation 不再合法——旧形状的键必须 fail-closed。
                        navigation: [{ label: "Unsafe", href: "javascript:alert(1)" }],
                    },
                },
            })
            .expect(400);
        // 旧 home 字段也同样被拒。
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({
                ...config,
                copy: {
                    "zh-CN": {
                        ...config.copy["zh-CN"],
                        home: { title: "x" },
                    },
                },
            })
            .expect(400);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, publicUrl: "https://credential:password@example.com" })
            .expect(400);
        // 未声明的语言直接拒绝，且不影响已保存的文案。
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...config, copy: { ...config.copy, "fr-FR": config.copy["zh-CN"] } })
            .expect(400);
        expect((await http().get("/api/public/site")).body.data.name).toBe("First site");
    });
    it("saves one typed public configuration and protects referenced media from deletion", async () => {
        const bytes = Buffer.from(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jZFoAAAAASUVORK5CYII=",
            "base64",
        );
        const upload = await http()
            .post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "site-brand")
            .set("Authorization", authorization)
            .field("business", "site")
            .field("accessType", "public")
            .attach("file", bytes, { filename: "logo.png", contentType: "image/png" })
            .expect(200);
        const file = upload.body.data[0];
        const config = (await http().get("/api/site").set("Authorization", authorization).expect(200)).body.data;
        const changed = {
            ...config,
            publicUrl: "https://example.test",
            logoUrl: "/api/proxy/file/" + encodeURIComponent(file.fileKey),
            copy: {
                ...config.copy,
                [config.defaultLanguage]: { ...config.copy[config.defaultLanguage], name: "Changed site" },
            },
        };
        await http().put("/api/site").set("Authorization", authorization).send(changed).expect(200);

        // 公开面反映默认语言的新文案与语言中立的 Logo；存储形状不泄漏给访客。
        const publicSite = (await http().get("/api/public/site")).body.data;
        expect({ name: publicSite.name, logoUrl: publicSite.logoUrl, publicUrl: publicSite.publicUrl }).toEqual({
            name: "Changed site",
            logoUrl: changed.logoUrl,
            publicUrl: "https://example.test",
        });
        expect(publicSite).not.toHaveProperty("copy");

        // 被引用的公开媒体不能删除。
        await http()
            .delete("/api/files/" + file.id)
            .set("Authorization", authorization)
            .expect(409);

        // 顶层中立图（logoUrl / seo.imageUrl）必须指向已登记的公开媒体。
        const privateUpload = await http()
            .post("/api/files/upload").field("uploadId", randomUUID()).field("purpose", "site-brand")
            .set("Authorization", authorization)
            .field("business", "site")
            .attach("file", bytes, { filename: "private.png", contentType: "image/png" })
            .expect(200);
        const privateUrl = "/api/proxy/file/" + encodeURIComponent(privateUpload.body.data[0].fileKey);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...changed, seo: { ...changed.seo, imageUrl: privateUrl } })
            .expect(400);
        await http()
            .put("/api/site")
            .set("Authorization", authorization)
            .send({ ...changed, logoUrl: privateUrl })
            .expect(400);
    });
});
