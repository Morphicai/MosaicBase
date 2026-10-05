/**
 * 取数请求必须带语言参数（任务 6.2：不同语言缓存不串用）。
 *
 * 缓存不串用的前提是**请求本身可区分**：React `cache()` 以参数为键，Next 的
 * fetch 缓存以 URL 为维度。两者都要求语言进入参数或查询串——只把语言放在
 * 组件状态里（或 `AsyncLocalStorage` 之类的全局位置）会让两个并发请求串味，
 * 正是 PB-05 禁止的错误。本文件断言这个前提。
 */
const fetchMock = jest.fn();

jest.mock("next/headers", () => ({
    headers: jest.fn(async () => new Headers()),
}));

describe("public content requests carry the language", () => {
    beforeEach(() => {
        fetchMock.mockReset();
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                code: 200,
                data: {
                    name: "Site",
                    description: "",
                    publicUrl: "https://example.test",
                    logoUrl: "",
                    home: {
                        eyebrow: "",
                        title: "Home",
                        description: "",
                        imageUrl: "",
                        action: { label: "Go", href: "/blog" },
                        highlights: [],
                    },
                    navigation: [],
                    footer: { text: "", links: [] },
                    seo: { title: "", description: "", imageUrl: "" },
                    language: "en-US",
                    copyMissing: false,
                    enabledLanguages: ["zh-CN", "en-US"],
                },
            }),
        });
        global.fetch = fetchMock as unknown as typeof fetch;
    });

    const requestedUrl = () => String(fetchMock.mock.calls[0][0]);

    it("asks for the site in the requested language", async () => {
        const { getSite } = require("../public-content");
        await getSite("en-US");
        expect(requestedUrl()).toContain("/api/public/site");
        expect(requestedUrl()).toContain("language=en-US");
    });

    it("asks for an article in the requested language", async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            status: 404,
            json: async () => ({ code: 404 }),
        });
        const { getArticle } = require("../public-content");
        await getArticle("hello-world", "en-US");
        expect(requestedUrl()).toContain("/api/public/articles/slug/hello-world");
        expect(requestedUrl()).toContain("language=en-US");
    });

    it("asks for the article list in the requested language", async () => {
        fetchMock.mockResolvedValue({
            ok: true,
            status: 200,
            json: async () => ({
                code: 200,
                data: { items: [], total: 0, page: 1, pageSize: 12, totalPages: 0 },
            }),
        });
        const { getArticles } = require("../public-content");
        await getArticles(1, "", "", 12, "en-US");
        expect(requestedUrl()).toContain("language=en-US");
    });

    it("omits the parameter only when no language is known", async () => {
        const { getSite } = require("../public-content");
        await getSite(undefined);
        // 没有请求头也没有显式语言时，把选择权交给服务端（它按站点默认语言处理）。
        expect(requestedUrl()).not.toContain("language=");
    });
});
