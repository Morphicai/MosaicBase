import "reflect-metadata";
import { Test } from "@nestjs/testing";
import { INestApplication, ValidationPipe } from "@nestjs/common";
import { Connection } from "typeorm";
import request from "supertest";
import { contentHttp } from "../../shared/testing/content-http";
import { randomUUID } from "crypto";
import { join } from "path";
import { tmpdir } from "os";
import { rmSync } from "fs";
import { TEST_ADMIN_ACCOUNT, TEST_ADMIN_PASSWORD } from "../../shared/testing/credentials";

/**
 * 分语言发布状态（任务 2.5，`article-localization` spec「分语言发布状态」与
 * 「缺失与未发布译文的公开行为」）。
 *
 * 覆盖四个场景：只发布中文 / 后续发布英文 / 单独撤下一种语言 / 组内互不影响。
 * 关键断言是「另一种语言的状态不被牵动」与「未发布语言返回 404 而不是回退」。
 */
const storageTestRoot = require("node:fs").realpathSync(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "mosaic-test-media-")));

describe("article localization publish boundary", () => {
    let app: INestApplication, authorization: string;
    const file = join(tmpdir(), `morphix-loc-publish-${randomUUID()}.sqlite`);
    const keys = [
        "DATABASE_PROVIDER",
        "SQLITE_DATABASE_PATH",
        "NODE_ENV",
        "TEST_MODE",
        "CACHE_PROVIDER",
        "STORAGE_PROVIDER", "STORAGE_DATA_DIR",
    ];
    const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
    beforeAll(async () => {
        Object.assign(process.env, {
            DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: file,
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
            .send({ account: TEST_ADMIN_ACCOUNT, password: TEST_ADMIN_PASSWORD, siteName: "Localized site" })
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
        for (const key of keys) {
            if (previous[key] === undefined) delete process.env[key];
            else process.env[key] = previous[key];
        }
        for (const suffix of ["", "-wal", "-shm", "-journal"]) rmSync(file + suffix, { force: true });
    }, 30000);
    const http = () => contentHttp(app.getHttpServer());
    // supertest 需要先选定方法才能设置请求头，这里统一走一个 POST helper。
    const post = (path: string) => http().post(path).set("Authorization", authorization);

    it("publishes each language independently and never lets one language fill another", async () => {
        const category = await post("/api/category").send({ name: "Journal", code: "journal" }).expect(201);
        const categoryId = category.body.data.id;

        // 中文译文：自成一组。
        const chinese = await post("/api/article")
            .send({ title: "中文标题", slug: "shared-slug", categoryId, content: "<p>中文正文</p>", language: "zh-CN" })
            .expect(201);
        const chineseId = chinese.body.data.id;
        const group = chinese.body.data.translationGroup;
        expect(group).toBeTruthy();

        // 英文译文：加入同一译文组，且可以复用同一个 slug（D2）。
        const english = await post("/api/article")
            .send({
                title: "English title",
                slug: "shared-slug",
                categoryId,
                content: "<p>English body</p>",
                language: "en-US",
                translationGroup: group,
            })
            .expect(201);
        const englishId = english.body.data.id;
        expect(english.body.data.translationGroup).toBe(group);

        // 场景 1：只发布中文。
        await post(`/api/article/${chineseId}/publish`).expect(201);
        expect(
            (await http().get("/api/public/articles/slug/shared-slug?language=zh-CN").expect(200)).body.data.title,
        ).toBe("中文标题");
        // 英文还没发布：不是「回退到中文」，而是 404。
        await http().get("/api/public/articles/slug/shared-slug?language=en-US").expect(404);

        // 列表同样按语言过滤：中文列表里有刚发布的那篇；英文列表里只有种子自带的
        // 那篇英文译文——本用例未发布的那份不在其中（这正是「只含已发布」的证据）。
        const zhList = (await http().get("/api/public/articles?language=zh-CN").expect(200)).body.data;
        expect(zhList.items.map((item: any) => item.slug)).toContain("shared-slug");
        const enList = (await http().get("/api/public/articles?language=en-US").expect(200)).body.data;
        const enSlugs = enList.items.map((item: any) => item.slug);
        expect(enSlugs).toContain("welcome-to-morphix");
        expect(enSlugs).not.toContain("shared-slug");

        // 场景 2：后续发布英文——中文那一份不受影响。
        await post(`/api/article/${englishId}/publish`).expect(201);
        const zhAfter = (await http().get("/api/public/articles/slug/shared-slug?language=zh-CN").expect(200)).body
            .data;
        const enAfter = (await http().get("/api/public/articles/slug/shared-slug?language=en-US").expect(200)).body
            .data;
        expect(zhAfter.title).toBe("中文标题");
        expect(enAfter.title).toBe("English title");
        // 同一个 slug、两种语言、两篇不同的文章——这正是语言内唯一性的意义。
        expect(zhAfter.id).not.toBe(enAfter.id);

        // 场景 3：单独归档英文，中文保持已发布。
        await post(`/api/article/${englishId}/archive`).expect(201);
        await http().get("/api/public/articles/slug/shared-slug?language=en-US").expect(404);
        expect(
            (await http().get("/api/public/articles/slug/shared-slug?language=zh-CN").expect(200)).body.data.title,
        ).toBe("中文标题");

        // 场景 4：重新发布英文，确认组内仍互不影响（撤下再发布不改动中文）。
        // 注意 `archive` 只改状态、不是软删除，所以这里走 publish 而不是 restore。
        await post(`/api/article/${englishId}/publish`).expect(201);
        expect(
            (await http().get("/api/public/articles/slug/shared-slug?language=en-US").expect(200)).body.data.title,
        ).toBe("English title");
        expect(
            (await http().get("/api/public/articles/slug/shared-slug?language=zh-CN").expect(200)).body.data.title,
        ).toBe("中文标题");
    });

    it("defaults to the site language and rejects a language the site has not declared", async () => {
        // 缺省请求与显式请求默认语言一致。
        const implicit = (await http().get("/api/public/articles").expect(200)).body.data;
        const defaultLanguage = (await http().get("/api/public/site").expect(200)).body.data.language;
        const explicit = (await http().get(`/api/public/articles?language=${defaultLanguage}`).expect(200)).body.data;
        expect(implicit).toEqual(explicit);

        // 未声明的语言：400，而不是静默当成默认语言。
        await http().get("/api/public/articles?language=fr-FR").expect(400);
        await http().get("/api/public/articles/slug/shared-slug?language=fr-FR").expect(400);
    });

    it("lists only published translations on public reads, and never leaks unpublished ones", async () => {
        const category = await post("/api/category").send({ name: "Translations", code: "translations" }).expect(201);
        const categoryId = category.body.data.id;

        // 译文的 slug 故意不同：hreflang 不能靠"同 slug 探测"。
        const zh = await post("/api/article")
            .send({ title: "中文原文", slug: "zh-original", categoryId, content: "<p>中文</p>", language: "zh-CN" })
            .expect(201);
        const group = zh.body.data.translationGroup;
        const en = await post("/api/article")
            .send({
                title: "English draft",
                slug: "en-counterpart",
                categoryId,
                content: "<p>SECRET-DRAFT-BODY</p>",
                language: "en-US",
                translationGroup: group,
            })
            .expect(201);
        const zhId = zh.body.data.id;
        const enId = en.body.data.id;

        const readZh = async () => (await http().get("/api/public/articles/slug/zh-original?language=zh-CN").expect(200)).body.data;

        // 英文只是草稿：中文详情不得暗示它存在，也不得带出草稿内容。
        await post(`/api/article/${zhId}/publish`).expect(201);
        let detail = await readZh();
        expect(detail.language).toBe("zh-CN");
        expect(detail.translations).toEqual([]);
        expect(JSON.stringify(detail)).not.toContain("SECRET-DRAFT-BODY");
        expect(JSON.stringify(detail)).not.toContain(group);

        // 英文发布后出现，且带的是英文自己的 slug。
        await post(`/api/article/${enId}/publish`).expect(201);
        detail = await readZh();
        expect(detail.translations).toEqual([{ language: "en-US", slug: "en-counterpart" }]);
        // 对称：英文详情指回中文；按 id 的读取路径同样带译文。
        const enDetail = (await http().get("/api/public/articles/slug/en-counterpart?language=en-US").expect(200)).body.data;
        expect(enDetail.translations).toEqual([{ language: "zh-CN", slug: "zh-original" }]);
        const byId = (await http().get(`/api/public/articles/${zhId}?language=zh-CN`).expect(200)).body.data;
        expect(byId.translations).toEqual([{ language: "en-US", slug: "en-counterpart" }]);
        expect(JSON.stringify(byId)).not.toContain(group);

        // 列表项自带语言。
        const list = (await http().get("/api/public/articles?language=en-US").expect(200)).body.data.items;
        expect(list.length).toBeGreaterThan(0);
        expect(list.every((item: any) => item.language === "en-US")).toBe(true);

        // 撤下英文后，中文详情不再列出它。
        await post(`/api/article/${enId}/archive`).expect(201);
        detail = await readZh();
        expect(detail.translations).toEqual([]);
    });
});
