import { buildSitemap, STATIC_PATHS } from "../sitemap";

const base = { publicUrl: "https://example.test", staticPaths: [] as string[] };
const urls = (entries: { url: string }[]) => entries.map((e) => e.url);

describe("buildSitemap", () => {
    it("lists the home page and the blog list once per language, each declaring the other languages", () => {
        const entries = buildSitemap({ ...base, languages: ["zh-CN", "en-US"], articles: [] });
        expect(urls(entries)).toEqual([
            "https://example.test/zh-CN",
            "https://example.test/zh-CN/blog",
            "https://example.test/en-US",
            "https://example.test/en-US/blog",
        ]);
        const home = entries.find((e) => e.url === "https://example.test/en-US");
        expect(home?.alternates?.languages).toEqual({
            "zh-CN": "https://example.test/zh-CN",
            "en-US": "https://example.test/en-US",
        });
    });

    it("declares no alternates when the site has a single language", () => {
        const entries = buildSitemap({ ...base, languages: ["zh-CN"], articles: [] });
        expect(entries.every((e) => e.alternates === undefined)).toBe(true);
    });

    it("lists an article under its own language prefix", () => {
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN", "en-US"],
            articles: [{ language: "zh-CN", slug: "hello", updatedAt: "2026-10-01T08:00:00.000Z", translations: [] }],
        });
        const article = entries.find((e) => e.url === "https://example.test/zh-CN/blog/hello");
        expect(article).toBeDefined();
        expect(article?.lastModified).toEqual(new Date("2026-10-01T08:00:00.000Z"));
    });

    it("declares a published translation at its own slug, and only the translations it was given", () => {
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN", "en-US"],
            articles: [
                { language: "zh-CN", slug: "hello", translations: [{ language: "en-US", slug: "greetings" }] },
                { language: "en-US", slug: "greetings", translations: [{ language: "zh-CN", slug: "hello" }] },
                { language: "zh-CN", slug: "only-chinese", translations: [] },
            ],
        });
        const get = (url: string) => entries.find((e) => e.url === url);
        expect(get("https://example.test/zh-CN/blog/hello")?.alternates?.languages).toEqual({
            "zh-CN": "https://example.test/zh-CN/blog/hello",
            "en-US": "https://example.test/en-US/blog/greetings",
        });
        expect(get("https://example.test/en-US/blog/greetings")?.alternates?.languages).toEqual({
            "en-US": "https://example.test/en-US/blog/greetings",
            "zh-CN": "https://example.test/zh-CN/blog/hello",
        });
        // 只发布了中文：不暗示英文存在，也不必自己声明自己。
        expect(get("https://example.test/zh-CN/blog/only-chinese")?.alternates).toBeUndefined();
    });

    it("does not declare a translation in a language the site no longer serves", () => {
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN", "en-US"],
            articles: [{ language: "zh-CN", slug: "hello", translations: [{ language: "ja-JP", slug: "konnichiwa" }] }],
        });
        const article = entries.find((e) => e.url === "https://example.test/zh-CN/blog/hello");
        expect(JSON.stringify(article)).not.toContain("ja-JP");
        expect(article?.alternates).toBeUndefined();
    });

    it("skips an article whose language is not among the served ones", () => {
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN"],
            articles: [{ language: "ja-JP", slug: "x", translations: [] }],
        });
        expect(urls(entries).some((u) => u.includes("/ja-JP"))).toBe(false);
    });

    it("encodes a non-ASCII slug exactly once", () => {
        const slug = encodeURIComponent("中文标题");
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN"],
            articles: [
                { language: "zh-CN", slug: "中文标题", translations: [] },
                { language: "zh-CN", slug, translations: [] },
            ],
        });
        // 两种写法落到同一个地址：既不会双重编码，也不会生成两条。
        const matches = urls(entries).filter((u) => u.includes("/blog/") && u !== "https://example.test/zh-CN/blog");
        expect(matches).toEqual([`https://example.test/zh-CN/blog/${slug}`]);
    });

    it("lists static pages once, without a language prefix or alternates", () => {
        const entries = buildSitemap({
            ...base,
            staticPaths: ["/products", "/docs"],
            languages: ["zh-CN", "en-US"],
            articles: [],
        });
        for (const path of ["/products", "/docs"]) {
            const matching = entries.filter((e) => e.url === `https://example.test${path}`);
            expect(matching).toHaveLength(1);
            expect(matching[0].alternates).toBeUndefined();
        }
    });

    it("has no duplicate URLs and no unprefixed home or blog entry", () => {
        const entries = buildSitemap({
            ...base,
            staticPaths: STATIC_PATHS,
            languages: ["zh-CN", "en-US"],
            articles: [{ language: "en-US", slug: "a", translations: [] }],
        });
        const list = urls(entries);
        expect(new Set(list).size).toBe(list.length);
        expect(list).not.toContain("https://example.test");
        expect(list).not.toContain("https://example.test/");
        expect(list).not.toContain("https://example.test/blog");
    });

    it("does not list pages that do not exist or are blocked in production", () => {
        expect(STATIC_PATHS).not.toContain("/news");
        expect(STATIC_PATHS).not.toContain("/components");
        expect(STATIC_PATHS).not.toContain("");
        expect(STATIC_PATHS).not.toContain("/blog");
    });

    it("strips a trailing slash from the public URL", () => {
        const entries = buildSitemap({ publicUrl: "https://example.test/", staticPaths: [], languages: ["zh-CN"], articles: [] });
        expect(entries[0].url).toBe("https://example.test/zh-CN");
    });
});
