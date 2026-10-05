import { Test, TestingModule } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { BadRequestException, ConflictException } from "@nestjs/common";
import { Connection } from "typeorm";
import { ArticleService } from "./article.service";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleOperationLogService } from "./services/article-operation-log.service";
import { SiteService } from "../site/site.service";
import { ArticleHttpCode } from "./enums/article-http-code.enum";

/**
 * 译文组写入逻辑（任务 2.1）。
 *
 * 语言的合法取值来自站点配置的启用语言，所以这里同时断言「写入了什么」与
 * 「怎么拒绝」——特别是未声明语言要说清是哪一种，而不是笼统 400。
 */
describe("ArticleService translation group writes", () => {
    let service: ArticleService;

    const category = { id: 7, name: "Journal", code: "journal" };
    const saved: { article: any; version: any } = { article: null, version: null };
    let findOneQueue: any[];

    const manager = {
        // create() 依次查：分类 → 组内重复语言 → 语言内 slug。测试按序喂结果。
        findOne: jest.fn(() => Promise.resolve(findOneQueue.length ? findOneQueue.shift() : null)),
        create: jest.fn((_entity: unknown, value: any) => ({ ...value })),
        save: jest.fn((value: any) => {
            // `save()` 收到的是实例而非类，用有无 `articleId` 区分文章与版本。
            if (value && value.articleId != null) {
                saved.version = { ...value, id: 201 };
                return Promise.resolve(saved.version);
            }
            saved.article = { ...value, id: 101 };
            return Promise.resolve(saved.article);
        }),
        update: jest.fn().mockResolvedValue(undefined),
    };
    const mockConnection = {
        createQueryRunner: () => ({
            connect: jest.fn(),
            startTransaction: jest.fn(),
            commitTransaction: jest.fn(),
            rollbackTransaction: jest.fn(),
            release: jest.fn(),
            manager,
        }),
    };
    const mockSiteService = {
        get: jest.fn(),
    };
    // `create()` 提交后会回读文章（`findOne` 走 queryBuilder），这个仓库 mock
    // 只需把已保存的行回放出去——本文件断言的是写入内容，不是回读的组装结果。
    const mockArticleRepository = {
        findOne: jest.fn(() => Promise.resolve(saved.article)),
        createQueryBuilder: jest.fn(() => {
            const builder: any = {
                leftJoinAndSelect: () => builder,
                where: () => builder,
                getOne: () => Promise.resolve(saved.article),
            };
            return builder;
        }),
    };

    const dto = (patch: Record<string, unknown> = {}) =>
        ({
            title: "Post",
            content: "<p>Body</p>",
            categoryId: category.id,
            ...patch,
        } as any);

    beforeEach(async () => {
        jest.clearAllMocks();
        saved.article = null;
        saved.version = null;
        findOneQueue = [category];
        mockSiteService.get.mockResolvedValue({ defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN", "en-US"] });
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                ArticleService,
                { provide: Connection, useValue: mockConnection },
                { provide: getRepositoryToken(ArticleEntity), useValue: mockArticleRepository },
                { provide: getRepositoryToken(ArticleVersionEntity), useValue: {} },
                { provide: getRepositoryToken(CategoryEntity), useValue: {} },
                { provide: ArticleOperationLogService, useValue: { logOperation: jest.fn() } },
                { provide: SiteService, useValue: mockSiteService },
            ],
        }).compile();
        service = module.get(ArticleService);
    });

    it("treats a single-language article as its own group and defaults to the site language", async () => {
        await service.create(dto(), "1");

        expect(saved.article.language).toBe("zh-CN");
        expect(typeof saved.article.translationGroup).toBe("string");
        expect(saved.article.translationGroup).toHaveLength(36);
    });

    it("joins an existing translation group when one is provided", async () => {
        await service.create(dto({ language: "en-US", translationGroup: "group-1" }), "1");

        // 组内还没有 en-US 译文（findOneQueue 只喂了分类），所以写入成功。
        expect(saved.article).toMatchObject({ language: "en-US", translationGroup: "group-1" });
    });

    it("rejects a second translation in the same language within one group", async () => {
        findOneQueue = [category, { id: 99, translationGroup: "group-1", language: "en-US" }];

        await expect(
            service.create(dto({ language: "en-US", translationGroup: "group-1" }), "1"),
        ).rejects.toMatchObject({
            response: { code: ArticleHttpCode.ARTICLE_TRANSLATION_LANGUAGE_EXISTS },
        });
        // 失败时不能落库。
        expect(saved.article).toBeNull();
    });

    it("rejects a language the site has not declared", async () => {
        await expect(service.create(dto({ language: "fr-FR" }), "1")).rejects.toBeInstanceOf(BadRequestException);
        await expect(service.create(dto({ language: "fr-FR" }), "1")).rejects.toMatchObject({
            response: { code: ArticleHttpCode.ARTICLE_LANGUAGE_NOT_ENABLED },
        });
        expect(saved.article).toBeNull();
    });

    it("scopes slug conflicts to one language, so two languages may share a slug", async () => {
        // 第一种语言用了 hello-world；查询队列里没有返回（即该语言内不存在），写入成功。
        await service.create(dto({ slug: "hello-world" }), "1");
        expect(saved.article).toMatchObject({ slug: "hello-world", language: "zh-CN" });

        // 第二种语言用同一个 slug，同样成功——这正是 D2 的落地点。
        findOneQueue = [category];
        await service.create(dto({ slug: "hello-world", language: "en-US" }), "1");
        expect(saved.article).toMatchObject({ slug: "hello-world", language: "en-US" });

        // 同一语言内重复则失败。
        findOneQueue = [category, { id: 102, slug: "hello-world", language: "en-US" }];
        await expect(service.create(dto({ slug: "hello-world", language: "en-US" }), "1")).rejects.toBeInstanceOf(
            ConflictException,
        );
    });
});
