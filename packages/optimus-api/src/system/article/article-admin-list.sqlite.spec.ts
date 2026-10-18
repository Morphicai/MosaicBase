import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleService } from "./article.service";

// sanitize-html@2.18 以 ESM 发布，Jest 27 无法加载；本测试不涉及正文清洗，换成直通桩。
jest.mock("sanitize-html", () => ({ __esModule: true, default: (html: string) => html }));

const history = readdirSync(join(__dirname, "../../migrations"))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];

/** 后台文章列表：language / translationGroup 过滤 + 译文状态摘要。真实 schema，不 mock 查询。 */
describe("ArticleService.findAll (admin list, sqlite, real migrations)", () => {
    let database: Connection;
    let service: ArticleService;

    const add = async (slug: string, language: string, group: string, status: string, isDeleted = false) => {
        const repo = database.getRepository(ArticleEntity);
        return repo.save(repo.create({ slug, language, translationGroup: group, status, categoryId: 1, userId: "1", isDeleted } as any));
    };

    beforeAll(async () => {
        database = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ArticleEntity, ArticleVersionEntity, CategoryEntity], migrations: history,
        });
        await database.runMigrations();
        await database.getRepository(CategoryEntity).save({ name: "N", code: "n", isBuiltIn: false, sortWeight: 0 } as any);
        service = new ArticleService(
            database.getRepository(ArticleEntity), database.getRepository(ArticleVersionEntity),
            database.getRepository(CategoryEntity), database, {} as any, {} as any, new StorageTransactions(database), new FileCatalog(database),
        );
        // 组 A：中文已发布 + 英文草稿；组 B：只有中文草稿；组 C：中英都已发布；组 D：英文已删除的译文
        await add("a", "zh-CN", "A", "published"); await add("a", "en-US", "A", "draft");
        await add("b", "zh-CN", "B", "draft");
        await add("c", "zh-CN", "C", "published"); await add("c", "en-US", "C", "published");
        await add("d", "zh-CN", "D", "published"); await add("d", "en-US", "D", "draft", true);
    });
    afterAll(async () => database.close());

    const list = (query: Record<string, unknown>) => service.findAll({ page: 1, pageSize: 50, ...query } as any);
    const summary = (item: any) => Object.fromEntries(item.translations.map((t: any) => [t.language, t.status]));

    it("returns every language when no language filter is given (admin list shows a language column)", async () => {
        expect((await list({})).total).toBe(6); // 已删除的不计
    });

    it("filters by language — it was silently ignored before", async () => {
        const en = await list({ language: "en-US" });
        expect(en.items.map((a) => a.slug).sort()).toEqual(["a", "c"]);
        expect(en.items.every((a) => a.language === "en-US")).toBe(true);
    });

    it("filters by translation group — the editor's 'peers' query was returning the whole table", async () => {
        const group = await list({ translationGroup: "A" });
        expect(group.items.map((a) => a.language).sort()).toEqual(["en-US", "zh-CN"]);
        expect((await list({ translationGroup: "no-such-group" })).total).toBe(0);
    });

    it("attaches the status of every language in the same group, drafts included", async () => {
        const zh = (await list({ language: "zh-CN" })).items;
        const bySlug = Object.fromEntries(zh.map((a) => [a.slug, summary(a)]));
        expect(bySlug.a).toEqual({ "zh-CN": "published", "en-US": "draft" });
        expect(bySlug.b).toEqual({ "zh-CN": "draft" }); // 缺英文：摘要里就没有 en-US
        expect(bySlug.c).toEqual({ "zh-CN": "published", "en-US": "published" });
    });

    it("does not count a deleted translation as existing", async () => {
        const d = (await list({ language: "zh-CN" })).items.find((a) => a.slug === "d")!;
        expect(summary(d)).toEqual({ "zh-CN": "published" });
    });

    it("uses one extra query for the whole page, not one per row", async () => {
        const spy = jest.spyOn(database.getRepository(ArticleEntity), "createQueryBuilder");
        await list({});
        // 列表本身 1 次 + 摘要 1 次，与行数无关
        expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
        spy.mockRestore();
    });
});
