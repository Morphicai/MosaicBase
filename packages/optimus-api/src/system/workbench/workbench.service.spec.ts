import { WorkbenchService } from "./workbench.service";
import { ArticleEntity } from "../article/entities/article.entity";
import { I18nEntryEntity } from "../i18n/entities/i18n-entry.entity";
import { StorageOperation } from "../oss/storage.entity";

/**
 * 工作台 summary 的分权与失败语义。仓库用桩替代(实体图与本次逻辑无关),
 * 聚焦:无权来源不出现、失败不当作 0、局部失败不拖垮其他来源、计数合并正确。
 */
describe("workbench summary", () => {
    const drafts = { count: jest.fn(async () => 3) };
    const i18nRows = {
        find: jest.fn(async () => [
            { namespace: "site", translations: { "zh-CN": "首页", "en-US": "Home" } },
            { namespace: "site", translations: { "zh-CN": "关于" } },
            { namespace: "site", translations: { "zh-CN": "联系" } },
        ]),
    };
    const operations = { count: jest.fn(async ({ where }: any) => (Array.isArray(where.status?.value ?? where.status?._value) ? 4 : 1)) };
    const connection = {
        getRepository: (entity: unknown) =>
            entity === ArticleEntity ? drafts : entity === I18nEntryEntity ? i18nRows : entity === StorageOperation ? operations : null,
    };
    const site = { enabledLanguages: jest.fn(async () => ["zh-CN", "en-US"]) };
    const probe = {
        getStatus: jest.fn(() => [
            { key: "broken-api", ok: false },
            { key: "healthy-api", ok: true },
        ]),
    };
    const manifests = {
        listStatus: jest.fn(async () => [
            { key: "broken-api", pending: true, enabled: true, error: null },
            { key: "stale-api", pending: false, enabled: true, error: "fetch 500" },
        ]),
    };
    const registry = {
        list: jest.fn(async () => [
            { key: "broken-api", installStatus: "failed" },
            { key: "healthy-api", installStatus: "installed" },
        ]),
    };
    const workbench = () =>
        new WorkbenchService(connection as any, site as any, probe as any, manifests as any, registry as any);

    it("queries no source without its permission and leaks nothing about them", async () => {
        const view = await workbench().summary([]);
        expect(view.sources).toEqual({});
        const limited = await workbench().summary(["platform:content:read"]);
        expect(Object.keys(limited.sources)).toEqual(["content"]);
        expect(limited.sources.content).toMatchObject({ state: "available", drafts: 3 });
    });

    it("aggregates every source for a wildcard operator with real counts", async () => {
        const view = await workbench().summary(["*"]);
        expect(Object.keys(view.sources).sort()).toEqual(["content", "i18n", "service", "storage"]);
        expect(view.sources.i18n).toMatchObject({
            state: "available",
            missing: 2,
            byLanguage: [{ locale: "en-US", missing: 2 }],
        });
        expect(view.sources.storage).toMatchObject({ state: "available", unfinished: 4, attention: 1 });
        // broken-api 三个原因合并为一项;healthy-api 不出现在异常里
        expect(view.sources.service).toMatchObject({ state: "available", abnormal: 2 });
        expect(view.sources.service.items).toEqual([
            { key: "broken-api", reasons: ["health", "install", "manifest_pending"] },
            { key: "stale-api", reasons: ["manifest_fetch"] },
        ]);
    });

    it("marks a failed source unavailable instead of zero and keeps the others intact", async () => {
        site.enabledLanguages.mockRejectedValueOnce(new Error("db gone"));
        const view = await workbench().summary(["platform:i18n:read", "platform:content:read"]);
        expect(view.sources.i18n).toMatchObject({ state: "unavailable", error: "i18n_SOURCE_UNAVAILABLE" });
        expect(view.sources.i18n).not.toHaveProperty("missing");
        expect(view.sources.content).toMatchObject({ state: "available", drafts: 3 });
    });
});
