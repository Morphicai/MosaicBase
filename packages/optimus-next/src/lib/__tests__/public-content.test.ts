import { defaultSiteConfig, resolveSiteConfig } from "@optimus/site-contract";

/**
 * 服务端取数（portal-content-rendering：404 不伪装、故障不伪装；语言必须进请求）。
 *
 * `react` 的 `cache()` 以参数为键，同一个测试文件里重复调用同样的参数会命中缓存，
 * 所以每个用例都 `jest.resetModules()` 后重新加载模块。
 */

type Reply = { ok?: boolean; status?: number; body?: unknown };

function mockFetch(reply: Reply | (() => Reply) | Error) {
    const calls: string[] = [];
    global.fetch = jest.fn(async (input: unknown) => {
        calls.push(String(input));
        if (reply instanceof Error) throw reply;
        const r = typeof reply === "function" ? reply() : reply;
        const status = r.status ?? 200;
        return { ok: r.ok ?? (status >= 200 && status < 300), status, json: async () => r.body } as unknown as Response;
    }) as unknown as typeof fetch;
    return calls;
}

const ok = (data: unknown): Reply => ({ status: 200, body: { code: 200, data } });
const list = ok({ items: [], total: 0, page: 1, pageSize: 12, totalPages: 0 });

async function load() {
    return await import("../public-content");
}

beforeEach(() => {
    jest.resetModules();
    delete process.env.OPTIMUS_GATEWAY_URL;
    delete process.env.OPTIMUS_API_URL;
});

describe("the request carries the language", () => {
    it("asks for the site in the requested language", async () => {
        const calls = mockFetch(ok(resolveSiteConfig(defaultSiteConfig("https://example.test"), "en-US")));
        const { getSite } = await load();
        const site = await getSite("en-US");
        expect(calls[0]).toBe("http://localhost:8084/api/public/site?language=en-US");
        expect(site.language).toBe("en-US");
    });

    it("sends no language parameter when none is known, so the server uses its default", async () => {
        const calls = mockFetch(ok(resolveSiteConfig(defaultSiteConfig())));
        const { getSite } = await load();
        await getSite(undefined);
        expect(calls[0]).toBe("http://localhost:8084/api/public/site");
    });

    it("asks for the article list in the requested language", async () => {
        const calls = mockFetch(list);
        const { getArticles } = await load();
        await getArticles({ page: 2, language: "en-US" });
        expect(calls[0]).toContain("/api/public/articles?");
        expect(calls[0]).toContain("language=en-US");
        expect(calls[0]).toContain("page=2");
        // 没给的分类与关键词不发送。
        expect(calls[0]).not.toContain("categoryCode=");
        expect(calls[0]).not.toContain("keyword=");
    });

    it("forwards the category filter", async () => {
        const calls = mockFetch(list);
        const { getArticles } = await load();
        await getArticles({ categoryCode: "news", language: "zh-CN" });
        expect(calls[0]).toContain("categoryCode=news");
        expect(calls[0]).toContain("language=zh-CN");
    });

    it("asks for an article in the requested language", async () => {
        const calls = mockFetch({ status: 404 });
        const { getArticle } = await load();
        await getArticle("hello-world", "en-US");
        expect(calls[0]).toBe("http://localhost:8084/api/public/articles/slug/hello-world?language=en-US");
    });

    it("uses the configured gateway and strips a trailing /api", async () => {
        process.env.OPTIMUS_GATEWAY_URL = "http://gateway.internal:9000/api/";
        const calls = mockFetch(list);
        const { getArticles } = await load();
        await getArticles();
        expect(calls[0].startsWith("http://gateway.internal:9000/api/public/articles")).toBe(true);
    });
});

describe("slugs", () => {
    it("encodes a non-ASCII slug exactly once, whether or not it arrived encoded", async () => {
        const calls = mockFetch({ status: 404 });
        const { getArticle } = await load();
        await getArticle("中文标题", "zh-CN");
        jest.resetModules();
        const second = await load();
        await second.getArticle(encodeURIComponent("中文标题"), "zh-CN");
        const expected = `http://localhost:8084/api/public/articles/slug/${encodeURIComponent("中文标题")}?language=zh-CN`;
        expect(calls[0]).toBe(expected);
        expect(calls[1]).toBe(expected);
    });
});

describe("not found is not a failure", () => {
    it("returns null for a 404, so the page can render a real 404", async () => {
        mockFetch({ status: 404 });
        const { getArticle } = await load();
        await expect(getArticle("gone", "en-US")).resolves.toBeNull();
    });

    it("returns the article when it exists", async () => {
        mockFetch(ok({ id: "1", slug: "x", title: "T", language: "en-US", translations: [] }));
        const { getArticle } = await load();
        const article = await getArticle("x", "en-US");
        expect(article?.title).toBe("T");
    });
});

describe("a failure is never rendered as not-found", () => {
    it("throws on a 5xx instead of returning null", async () => {
        mockFetch({ status: 503 });
        const { getArticle, PublicContentError } = await load();
        await expect(getArticle("x", "en-US")).rejects.toBeInstanceOf(PublicContentError);
    });

    it("carries the HTTP status on the error", async () => {
        mockFetch({ status: 502 });
        const { getArticle } = await load();
        await expect(getArticle("x")).rejects.toMatchObject({ status: 502 });
    });

    it("throws when the backend cannot be reached", async () => {
        mockFetch(new Error("ECONNREFUSED"));
        const { getArticle, PublicContentError } = await load();
        await expect(getArticle("x")).rejects.toBeInstanceOf(PublicContentError);
    });

    it("throws for the list on a 5xx as well", async () => {
        mockFetch({ status: 500 });
        const { getArticles } = await load();
        await expect(getArticles()).rejects.toMatchObject({ status: 500 });
    });

    it("throws when the site language is not enabled, instead of returning another language", async () => {
        mockFetch({ status: 400 });
        const { getSite } = await load();
        await expect(getSite("fr-FR")).rejects.toMatchObject({ status: 400 });
    });

    it("throws when the site configuration breaks the contract", async () => {
        mockFetch(ok({ name: "only a name" }));
        const { getSite } = await load();
        await expect(getSite("en-US")).rejects.toThrow();
    });

    it("treats a 200 with a non-success business code as a failure", async () => {
        mockFetch({ status: 200, body: { code: 500, msg: "boom" } });
        const { getArticle } = await load();
        await expect(getArticle("x")).rejects.toMatchObject({ status: 502 });
    });
});

describe("getEnabledSite", () => {
    it("returns null for a language the site has not enabled, so metadata cannot turn a 404 into a 500", async () => {
        mockFetch({ status: 400 });
        const { getEnabledSite } = await load();
        await expect(getEnabledSite("fr-FR")).resolves.toBeNull();
    });

    it("still throws for a real failure", async () => {
        mockFetch({ status: 503 });
        const { getEnabledSite, PublicContentError } = await load();
        await expect(getEnabledSite("en-US")).rejects.toBeInstanceOf(PublicContentError);
    });

    it("returns the site when the language is enabled", async () => {
        mockFetch(ok(resolveSiteConfig(defaultSiteConfig("https://example.test"), "en-US")));
        const { getEnabledSite } = await load();
        expect((await getEnabledSite("en-US"))?.language).toBe("en-US");
    });
});

describe("getLanguagesWithCopy", () => {
    it("lists only the languages that have their own copy", async () => {
        const config = parseSiteConfigWith(["zh-CN", "en-US", "ja-JP"]);
        global.fetch = jest.fn(async (input: unknown) => {
            const language = new URL(String(input)).searchParams.get("language") as string;
            return {
                ok: true,
                status: 200,
                json: async () => ({ code: 200, data: resolveSiteConfig(config, language) }),
            } as unknown as Response;
        }) as unknown as typeof fetch;
        const { getLanguagesWithCopy } = await load();
        await expect(getLanguagesWithCopy(["zh-CN", "en-US", "ja-JP"])).resolves.toEqual(["zh-CN", "en-US"]);
    });
});

/** 启用了某些语言、但只有 zh-CN 与 en-US 有文案的配置。 */
function parseSiteConfigWith(enabled: string[]) {
    const base = defaultSiteConfig("https://example.test");
    return { ...base, enabledLanguages: enabled };
}

describe("getAllArticles", () => {
    const pageOf = (page: number, totalPages: number, count: number) =>
        ok({
            items: Array.from({ length: count }, (_, i) => ({ id: `${page}-${i}`, slug: `s-${page}-${i}`, language: "en-US" })),
            total: 0,
            page,
            pageSize: 2,
            totalPages,
        });

    it("walks every page of one language and stops at the last", async () => {
        const calls: string[] = [];
        global.fetch = jest.fn(async (input: unknown) => {
            calls.push(String(input));
            const page = Number(new URL(String(input)).searchParams.get("page"));
            const reply = pageOf(page, 3, page === 3 ? 1 : 2);
            return { ok: true, status: 200, json: async () => reply.body } as unknown as Response;
        }) as unknown as typeof fetch;
        const { getAllArticles } = await load();
        const items = await getAllArticles("en-US", 2);
        expect(items).toHaveLength(5);
        expect(calls).toHaveLength(3);
        for (const url of calls) expect(new URL(url).searchParams.get("language")).toBe("en-US");
    });

    it("returns nothing for a language without articles, after one request", async () => {
        const calls = mockFetch(pageOf(1, 0, 0));
        const { getAllArticles } = await load();
        await expect(getAllArticles("ja-JP")).resolves.toEqual([]);
        expect(calls).toHaveLength(1);
    });

    it("fails loudly instead of returning a silently truncated list when the page cap is hit", async () => {
        mockFetch(pageOf(1, 100000, 2));
        const { getAllArticles } = await load();
        await expect(getAllArticles("en-US", 2, 3)).rejects.toThrow(/page limit/);
    });

    it("propagates a failure on any page", async () => {
        let n = 0;
        global.fetch = jest.fn(async () => {
            n += 1;
            if (n === 2) return { ok: false, status: 503, json: async () => null } as unknown as Response;
            const reply = pageOf(n, 3, 2);
            return { ok: true, status: 200, json: async () => reply.body } as unknown as Response;
        }) as unknown as typeof fetch;
        const { getAllArticles } = await load();
        await expect(getAllArticles("en-US", 2)).rejects.toMatchObject({ status: 503 });
    });
});
