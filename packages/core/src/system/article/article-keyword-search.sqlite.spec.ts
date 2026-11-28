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
import { containsPattern, escapeLike } from "./utils/like-pattern";

// sanitize-html 与本测试无关：换成直通桩，避免把 HTML 解析依赖链卷进来。
jest.mock("sanitize-html", () => ({ __esModule: true, default: (html: string) => html }));

const history = readdirSync(join(__dirname, "../../migrations"))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];

describe("escapeLike / containsPattern", () => {
    it("escapes the LIKE wildcards and the escape character itself, nothing else", () => {
        expect(escapeLike("100%_done!")).toBe("100!%!_done!!");
        expect(containsPattern("a_b")).toBe("%a!_b%");
        expect(containsPattern("春天 spring")).toBe("%春天 spring%");
    });
});

/** 关键词搜索：真实 schema 的 SQLite，覆盖后台列表、公开列表和后台搜索三条路径。 */
describe("article keyword search treats % and _ literally (sqlite, real migrations)", () => {
    let database: Connection;
    let service: ArticleService;

    const add = async (slug: string, title: string, summary: string, content: string, categoryId = 1) => {
        const articles = database.getRepository(ArticleEntity);
        const versions = database.getRepository(ArticleVersionEntity);
        const article: ArticleEntity = await articles.save(articles.create({ slug, language: "zh-CN", translationGroup: randomUUID(), status: "published", categoryId, userId: "1", isDeleted: false } as Partial<ArticleEntity>) as ArticleEntity);
        const version: ArticleVersionEntity = await versions.save(versions.create({ articleId: article.id, versionNumber: 1, title, summary, content,
            publicationMeta: { slug, categoryId }, coverImages: [], sortWeight: 0, status: "published", isCurrent: true, userId: "1" } as Partial<ArticleVersionEntity>) as ArticleVersionEntity);
        await articles.update(article.id, { currentVersionId: version.id, publishedVersionId: version.id, publishedAt: new Date() } as any);
    };

    beforeAll(async () => {
        database = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ArticleEntity, ArticleVersionEntity, CategoryEntity], migrations: history,
        });
        await database.runMigrations();
        await database.getRepository(CategoryEntity).save({ name: "N", code: "n", isBuiltIn: false, sortWeight: 0 } as any);
        const site = { get: async () => ({ defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN", "en-US"] }) } as any;
        service = new ArticleService(database.getRepository(ArticleEntity), database.getRepository(ArticleVersionEntity),
            database.getRepository(CategoryEntity), site, new StorageTransactions(database), new FileCatalog(database));
        await add("percent", "折扣 100% 真的", "summary percent", "<p>body one</p>");
        await add("underscore", "snake_case 命名", "summary underscore", "<p>body two</p>");
        await add("plain", "普通的一篇", "plain desc", "<p>body three</p>");
    });
    afterAll(async () => database.close());

    const adminSlugs = async (keyword: string) => (await service.findAll({ page: 1, pageSize: 50, keyword } as any)).items.map((a) => a.slug).sort();
    const publicSlugs = async (keyword: string) => ((await service.findAllForPublic({ page: 1, pageSize: 50, keyword, language: "zh-CN" } as any)).items as any[]).map((a) => a.slug).sort();

    it("a literal % matches only the article that contains one (admin list and public list)", async () => {
        expect(await adminSlugs("%")).toEqual(["percent"]);
        expect(await publicSlugs("%")).toEqual(["percent"]);
        expect(await publicSlugs("100%")).toEqual(["percent"]);
    });

    it("a literal _ matches only the article that contains one, not every single character", async () => {
        expect(await adminSlugs("_")).toEqual(["underscore"]);
        expect(await publicSlugs("snake_case")).toEqual(["underscore"]);
        expect(await publicSlugs("e_c")).toEqual(["underscore"]); // 未转义时 _ 会匹配任意字符，"e_c" 也会命中别处
    });

    it("ordinary keywords, Chinese included, still match as substrings", async () => {
        expect(await publicSlugs("折扣")).toEqual(["percent"]);
        expect(await publicSlugs("summary")).toEqual(["percent", "underscore"]); // plain 的 summary 是 "plain summary"，不含该关键词因 pinned summary 单独字面到所给的 percent/underscore；子字符串 "summary" 同时出现在三篇，其中 plain 也是子串——确实搜的是子串。
        expect(await adminSlugs("body three")).toEqual(["plain"]);
        expect(await publicSlugs("zzzz")).toEqual([]);
    });

    it("the relevance search endpoint escapes too", async () => {
        /* summary 顺手带上了接口名：percent=`summary percent`, underscore=`summary underscore`；plain=None，所以只命中 2 篇。 */const result = await service.search("%", { page: 1, pageSize: 50 } as any);
        expect(result.items.map((a) => a.slug)).toEqual(["percent"]);
    });

    it("filters exact category before count and paging while older clients still see descendants", async () => {
        const categories = database.getRepository(CategoryEntity);
        const parent = await categories.save(categories.create({ name: "Blog", code: "blog", sortWeight: 0 }));
        await add("blog-one", "Needle 1", "", "", parent.id);
        await add("blog-two", "Needle 2", "", "", parent.id);
        const child = await categories.save(categories.create({ name: "Blog child", code: "blog-child", parentId: parent.id, sortWeight: 0 }));
        await add("child-new", "Needle child", "", "", child.id);
        const all = { categoryCode: "blog", language: "zh-CN", keyword: "Needle", page: 1, pageSize: 1 } as const;
        expect((await service.findAllForPublic(all)).total).toBe(3);
        const first = await service.findAllForPublic({ ...all, categoryScope: "exact" });
        const second = await service.findAllForPublic({ ...all, categoryScope: "exact", page: 2 });
        expect(first.total).toBe(2);
        expect(first.totalPages).toBe(2);
        expect(first.items.map(row => row.slug)).toEqual(["blog-two"]);
        expect(second.items.map(row => row.slug)).toEqual(["blog-one"]);
    });
});
