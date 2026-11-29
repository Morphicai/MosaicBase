/**
 * i18n service 单测:mock repo,钉住核心约束——
 * 公开读的 zh-CN 回退、writeTranslation 只补缺失、(namespace,key) 入参校验。
 * (AI 翻译已全部走 agent-service,单轮批量翻译与其测试一并退役)
 */
import { BadRequestException, NotFoundException } from "@nestjs/common";
import { I18nService } from "../i18n.service";
import { createTextReferenceResolver, isPublicTextReference, type MetadataReference, type TranslationReference } from "@mosaic-base/site-contract";

const mkRepo = (rows: any[] = []) => ({
    manager: { getRepository: jest.fn(() => ({ findOne: jest.fn().mockResolvedValue({ contentRevision: 7 }) })) },
    find: jest.fn().mockResolvedValue(rows),
    findOne: jest.fn().mockResolvedValue(null),
    save: jest.fn().mockImplementation(async (r) => r),
    create: jest.fn().mockImplementation((r) => r),
    remove: jest.fn(),
    createQueryBuilder: jest.fn(),
});

const svc = (repo: any) => new I18nService(repo as any);

/**
 * listEntries 无关键词分支走 createQueryBuilder 链式调用,mkRepo 的
 * createQueryBuilder 本身没配置返回值,这里补一个支持
 * where/orderBy/skip/take/getManyAndCount 链式调用的假 qb。
 */
const mkChainableQb = (list: any[], total: number) => {
    const qb: any = {};
    qb.where = jest.fn().mockReturnValue(qb);
    qb.orderBy = jest.fn().mockReturnValue(qb);
    qb.skip = jest.fn().mockReturnValue(qb);
    qb.take = jest.fn().mockReturnValue(qb);
    qb.getManyAndCount = jest.fn().mockResolvedValue([list, total]);
    return qb;
};

describe("I18nService", () => {
    describe("publicRead", () => {
        const rows = [
            { key: "a", translations: { "zh-CN": "甲", "en-US": "A" } },
            { key: "b", translations: { "zh-CN": "乙" } },
            { key: "c", translations: {} },
        ];

        it("目标 locale 有译文用译文,缺失回退 zh-CN,全缺跳过", async () => {
            const out = await svc(mkRepo(rows)).publicRead("portal", "en-US");
            expect(out).toEqual({ a: "A", b: "乙" });
        });

        it("namespace 无键抛 404", async () => {
            await expect(svc(mkRepo([])).publicRead("nope", "zh-CN")).rejects.toThrow(NotFoundException);
        });

        it("keeps fallback languages out of exact locale reads", async () => {
            const service = svc(mkRepo(rows));
            await expect(service.publicReadResolved("portal", "en-US", true)).resolves.toEqual({
                messages: { a: "A" }, resolvedLocales: { a: "en-US" },
            });
            await expect(service.publicRead("portal", "en-US")).resolves.toEqual({ a: "A", b: "乙" });
        });

        it("uses the full target locale, site default and English for seeded public labels", async () => {
            const repo = mkRepo([
                { key: "nav.news", translations: { "fr-CA": "Actualités", fr: "Infos", "zh-CN": "新闻", "en-US": "News" } },
                { key: "nav.articles", translations: { fr: "Articles du site", "en-US": "Articles" } },
                { key: "nav.announcements", translations: { "zh-CN": "公告", "en-US": "Announcements" } },
            ]);
            const service = new I18nService(repo as any, undefined, undefined, { get: async () => ({ defaultLanguage: "fr" }) } as any);
            expect(await service.publicRead("portal", "fr-CA")).toEqual({
                "nav.news": "Actualités", "nav.articles": "Articles du site", "nav.announcements": "Announcements",
            });
        });
    });

    describe("create 校验", () => {
        it("非法 namespace 被拒", async () => {
            await expect(
                svc(mkRepo()).create({ namespace: "Bad_NS", key: "k", translations: { "zh-CN": "x" } }),
            ).rejects.toThrow(BadRequestException);
        });

        it("非法 locale 被拒", async () => {
            await expect(
                svc(mkRepo()).create({ namespace: "ns", key: "k", translations: { zhCN: "x" } as any }),
            ).rejects.toThrow(BadRequestException);
        });
    });

});

describe("shared text references", () => {
    const brand: MetadataReference = { kind: "ref", scope: "shared", group: "brand", field: "name" };
    const message: TranslationReference = {
        kind: "message", namespace: "portal", key: "signIn", fallback: { text: "Sign in", locale: "en-US" },
        parameters: { brand },
    };

    it("resolves mixed fragments and reuses reads across multiple consumers", async () => {
        const messages = jest.fn(async () => ({ signIn: "{brand}にログイン" }));
        const metadata = jest.fn(async () => ({ text: "Mosaic", locale: "ja" }));
        const resolve = createTextReferenceResolver({ messages, metadata }, "ja", "en-US");
        const label = { kind: "text", parts: ["→ ", message, " · ", brand] } as const;
        const value = { kind: label.kind, parts: [...label.parts] };
        await expect(Promise.all([resolve(value, 100), resolve(message, 100)])).resolves.toEqual([
            { text: "→ Mosaicにログイン · Mosaic", locale: "ja" },
            { text: "Mosaicにログイン", locale: "ja" },
        ]);
        expect(messages).toHaveBeenCalledTimes(1);
        expect(metadata).toHaveBeenCalledTimes(1);
        expect(metadata).toHaveBeenCalledWith(brand, "ja");
    });

    it("tries default language and falls back to stored text when sources disappear", async () => {
        const metadata = jest.fn(async () => undefined);
        const resolve = createTextReferenceResolver({
            messages: async (_, locale) => locale === "en-US" ? { signIn: "Continue" } : {},
            metadata,
        }, "fr", "en-US");
        await expect(resolve(message, 100)).resolves.toEqual({ text: "Continue", locale: "en-US" });
        await expect(resolve(message, 7)).resolves.toEqual(message.fallback);
        await expect(resolve(brand, 100, { text: "Company" })).resolves.toEqual({ text: "Company" });
    });

    it("rejects private references including references inside a message", () => {
        const privateReference = { ...brand, scope: "app:demo" };
        expect(isPublicTextReference(brand, 100)).toBe(true);
        expect(isPublicTextReference(privateReference, 100)).toBe(false);
        expect(isPublicTextReference({ ...message, parameters: { brand: privateReference } }, 100)).toBe(false);
    });
});

describe("listEntries", () => {
    describe("无关键词:走 createQueryBuilder 的 DB 层分页", () => {
        it("链式调用 where/orderBy/skip/take,返回 list/total/page/pageSize", async () => {
            const dbList = [{ key: "a", translations: { "zh-CN": "甲" } }];
            const repo = mkRepo();
            const qb = mkChainableQb(dbList, 1);
            repo.createQueryBuilder.mockReturnValue(qb);

            const out = await svc(repo).listEntries("portal", 2, 10);

            expect(repo.createQueryBuilder).toHaveBeenCalledWith("e");
            expect(qb.where).toHaveBeenCalledWith("e.namespace = :namespace", { namespace: "portal" });
            expect(qb.orderBy).toHaveBeenCalledWith("e.key", "ASC");
            // page=2, pageSize=10 → skip 10
            expect(qb.skip).toHaveBeenCalledWith(10);
            expect(qb.take).toHaveBeenCalledWith(10);
            expect(out).toEqual({ list: dbList, total: 1, page: 2, pageSize: 10, namespaceRevision: 7 });
        });

        it("默认 page/pageSize 生效(page=1, pageSize=50 → skip 0)", async () => {
            const repo = mkRepo();
            const qb = mkChainableQb([], 0);
            repo.createQueryBuilder.mockReturnValue(qb);

            await svc(repo).listEntries("portal");

            expect(qb.skip).toHaveBeenCalledWith(0);
            expect(qb.take).toHaveBeenCalledWith(50);
        });
    });

    describe("有关键词:应用层过滤 + 排序 + 分页", () => {
        const rows = [
            { key: "greeting", translations: { "zh-CN": "你好", "en-US": "Hello" } },
            { key: "farewell", translations: { "zh-CN": "再见", "en-US": "Bye" } },
            { key: "notice", translations: { "zh-CN": "通知", "en-US": "Notice board" } },
        ];

        it("关键词命中 key(不区分大小写)", async () => {
            const out = await svc(mkRepo(rows)).listEntries("portal", 1, 50, "GREET");
            expect(out.list).toEqual([rows[0]]);
            expect(out.total).toBe(1);
        });

        it("关键词命中 translations 里某个 locale 的译文值(不区分大小写)", async () => {
            const out = await svc(mkRepo(rows)).listEntries("portal", 1, 50, "hello");
            expect(out.list).toEqual([rows[0]]);
            expect(out.total).toBe(1);
        });

        it("关键词完全不匹配任何记录:返回空列表,total 为 0", async () => {
            const out = await svc(mkRepo(rows)).listEntries("portal", 1, 50, "不存在的词xyz");
            expect(out.list).toEqual([]);
            expect(out.total).toBe(0);
        });

        it("多条记录匹配时按 key 升序排列", async () => {
            // 三条都命中 "e"(farewell/greeting 的 key 含 e,notice 译文 "Notice" 也含 e)
            const out = await svc(mkRepo(rows)).listEntries("portal", 1, 50, "e");
            expect(out.list.map((r: any) => r.key)).toEqual(["farewell", "greeting", "notice"]);
            expect(out.total).toBe(3);
        });

        it("分页:超过一页时按 page/pageSize 切片,total 是过滤后的全部匹配数", async () => {
            // 6 条记录 key 全部含 "item",按字母序排列后验证分页切片
            const manyRows = Array.from({ length: 6 }, (_, i) => ({
                key: `item-${i}`,
                translations: { "zh-CN": `条目${i}` },
            }));
            const svcInst = svc(mkRepo(manyRows));

            const page1 = await svcInst.listEntries("portal", 1, 2, "item");
            expect(page1.list.map((r: any) => r.key)).toEqual(["item-0", "item-1"]);
            expect(page1.total).toBe(6);
            expect(page1.page).toBe(1);
            expect(page1.pageSize).toBe(2);

            const page2 = await svcInst.listEntries("portal", 2, 2, "item");
            expect(page2.list.map((r: any) => r.key)).toEqual(["item-2", "item-3"]);
            expect(page2.total).toBe(6);

            const page3 = await svcInst.listEntries("portal", 3, 2, "item");
            expect(page3.list.map((r: any) => r.key)).toEqual(["item-4", "item-5"]);
            expect(page3.total).toBe(6);
        });
    });
});

describe("agent 工具端点的业务逻辑", () => {
    const rows = [
        { key: "a", id: "1", rowRevision: 1, translations: { "zh-CN": "甲" }, remark: "备注A" },
        { key: "b", id: "2", rowRevision: 1, translations: { "zh-CN": "乙", "en-US": "Manual-B" }, remark: null },
    ];

    it("listMissing 只列缺目标语言且有源文的键", async () => {
        const out = await svc(mkRepo(rows)).listMissing("portal", "en-US");
        expect(out).toEqual([{ key: "a", source: "甲", remark: "备注A", rowRevision: 1, entryId: "1" }]);
    });

    it("空白目标译文算缺失，空白源文不会暴露给公开面", async () => {
        const entries = [
            { namespace: "portal", key: "blank-target", id: "3", rowRevision: 1, translations: { "zh-CN": "源文", "en-US": "  " }, remark: null },
            { namespace: "portal", key: "blank-source", translations: { "zh-CN": "  " }, remark: null },
        ];
        const repo = mkRepo(entries);
        expect(await svc(repo).listMissing("portal", "en-US")).toEqual([{ key: "blank-target", source: "源文", remark: null, rowRevision: 1, entryId: "3" }]);
        expect(await svc(repo).publicRead("portal", "en-US")).toEqual({ "blank-target": "源文" });
    });

    // 导入导出持久化由 i18n-import.sqlite.spec.ts 的真实仓库验证。
});

describe("translation input preconditions", () => {
    it("requires a captured row revision before touching the repository", async () => {
        await expect(svc(mkRepo()).writeTranslation({ entryId: "1", namespace: "portal", key: "search", locale: "en-US", text: "Search", expectedRevision: undefined as any })).rejects.toThrow("I18N_REVISION_REQUIRED");
    });
    it("rejects blank text and malformed locale with a valid revision", async () => {
        await expect(svc(mkRepo()).writeTranslation({ entryId: "1", namespace: "portal", key: "search", locale: "en-US", text: "  ", expectedRevision: 1 })).rejects.toThrow(BadRequestException);
        await expect(svc(mkRepo()).writeTranslation({ entryId: "1", namespace: "portal", key: "search", locale: "invalid_locale", text: "Search", expectedRevision: 1 })).rejects.toThrow(BadRequestException);
    });
});
