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

    it("does not list pages that do not exist or language-prefixed entries", () => {
        expect(STATIC_PATHS).not.toContain("/news");
        expect(STATIC_PATHS).not.toContain("");
        expect(STATIC_PATHS).not.toContain("/blog");
    });

    it("聚合注册根:启用的根与子页列出,停用的根连子页一起消失", () => {
        // 含 /docs:/docs 根与 staticPaths 里的文档子页都列出;/products 未注册,不列。
        const enabled = buildSitemap({
            ...base,
            languages: ["zh-CN"],
            articles: [],
            staticPaths: ["/products", "/docs", "/docs/getting-started"],
            zoneRoots: ["/docs"],
        });
        expect(urls(enabled)).toContain("https://example.test/docs");
        expect(urls(enabled)).toContain("https://example.test/docs/getting-started");
        expect(urls(enabled)).not.toContain("https://example.test/products");

        // 不含 /docs:根与其子页都不列;/products 注册后自动补列。
        const disabled = buildSitemap({
            ...base,
            languages: ["zh-CN"],
            articles: [],
            staticPaths: ["/products", "/docs", "/docs/getting-started"],
            zoneRoots: ["/products"],
        });
        expect(urls(disabled)).not.toContain("https://example.test/docs");
        expect(urls(disabled)).not.toContain("https://example.test/docs/getting-started");
        expect(urls(disabled)).toContain("https://example.test/products");
    });

    it("注册根聚合不列 /blog 与私有/调试图径", () => {
        const entries = buildSitemap({
            ...base,
            languages: ["zh-CN"],
            articles: [],
            staticPaths: [],
            zoneRoots: ["/blog", "/docs", "/debug-login", "/auth-modal-demo", "/components", "/activity"],
        });
        const list = urls(entries);
        expect(list).toContain("https://example.test/docs");
        // /components 是 zone-marketing 正式页(已移出 DEBUG_PREFIXES),/activity 是 zone-content 演示行——都是注册根,照常列出。
        expect(list).toContain("https://example.test/components");
        expect(list).toContain("https://example.test/activity");
        expect(list).not.toContain("https://example.test/blog");
        expect(list).not.toContain("https://example.test/debug-login");
        expect(list).not.toContain("https://example.test/auth-modal-demo");
    });

    it("strips a trailing slash from the public URL", () => {
        const entries = buildSitemap({ publicUrl: "https://example.test/", staticPaths: [], languages: ["zh-CN"], articles: [] });
        expect(entries[0].url).toBe("https://example.test/zh-CN");
    });
});

describe("buildSitemap: static template pages", () => {
    const build = () => buildSitemap({
        publicUrl: "https://example.test",
        languages: ["zh-CN", "en-US"],
        articles: [{ language: "zh-CN", slug: "a", translations: [] }],
    });

    it("lists the template pages the fixed header links to, once each and without a language prefix", () => {
        const list = urls(build());
        for (const path of ["/products", "/use-cases", "/pricing", "/docs", "/docs/getting-started", "/docs/api/auth"]) {
            expect(list.filter((u) => u === "https://example.test" + path)).toHaveLength(1);
        }
    });

    it("gives template pages no alternates, since they have no translations", () => {
        const docs = build().find((e) => e.url === "https://example.test/docs");
        expect(docs?.alternates).toBeUndefined();
    });

    it("every non-template entry still carries a language prefix", () => {
        const rest = urls(build()).filter((u) => !STATIC_PATHS.some((p) => u === "https://example.test" + p));
        expect(rest.every((u) => /^https:\/\/example\.test\/(zh-CN|en-US)(\/|$)/.test(u))).toBe(true);
    });

    it("never lists the removed /news routes", () => {
        expect(STATIC_PATHS.some((p) => p.startsWith("/news"))).toBe(false);
    });
});

describe("buildSitemap: x-default", () => {
    const site = { publicUrl: "https://example.test", staticPaths: [] as string[], defaultLanguage: "zh-CN" };

    it("adds x-default to the home page and the blog list, pointing at the default language", () => {
        const entries = buildSitemap({ ...site, languages: ["zh-CN", "en-US"], articles: [] });
        const home = entries.find((e) => e.url === "https://example.test/en-US");
        expect(home?.alternates?.languages).toEqual({
            "zh-CN": "https://example.test/zh-CN",
            "en-US": "https://example.test/en-US",
            "x-default": "https://example.test/zh-CN",
        });
        const blog = entries.find((e) => e.url === "https://example.test/zh-CN/blog");
        expect(blog?.alternates?.languages?.["x-default"]).toBe("https://example.test/zh-CN/blog");
    });

    it("adds x-default to an article only when the default-language version is published", () => {
        const entries = buildSitemap({
            ...site,
            languages: ["zh-CN", "en-US", "ja-JP"],
            articles: [
                { language: "en-US", slug: "greetings", translations: [{ language: "zh-CN", slug: "hello" }] },
                { language: "zh-CN", slug: "hello", translations: [{ language: "en-US", slug: "greetings" }] },
                // 没有默认语言的版本：不写 x-default。
                { language: "en-US", slug: "only-en-ja", translations: [{ language: "ja-JP", slug: "ja-version" }] },
            ],
        });
        const get = (url: string) => entries.find((e) => e.url === url)?.alternates?.languages;
        expect(get("https://example.test/en-US/blog/greetings")).toEqual({
            "en-US": "https://example.test/en-US/blog/greetings",
            "zh-CN": "https://example.test/zh-CN/blog/hello",
            "x-default": "https://example.test/zh-CN/blog/hello",
        });
        // 当前文章自己就是默认语言：x-default 指向它自己。
        expect(get("https://example.test/zh-CN/blog/hello")?.["x-default"]).toBe("https://example.test/zh-CN/blog/hello");
        const noDefault = get("https://example.test/en-US/blog/only-en-ja");
        expect(noDefault).toEqual({
            "en-US": "https://example.test/en-US/blog/only-en-ja",
            "ja-JP": "https://example.test/ja-JP/blog/ja-version",
        });
        expect(noDefault).not.toHaveProperty("x-default");
    });

    it("does not count a default-language translation the site no longer serves", () => {
        const entries = buildSitemap({
            ...site,
            languages: ["en-US", "ja-JP"],
            articles: [
                { language: "en-US", slug: "a", translations: [{ language: "zh-CN", slug: "x" }, { language: "ja-JP", slug: "b" }] },
            ],
        });
        const languages = entries.find((e) => e.url === "https://example.test/en-US/blog/a")?.alternates?.languages;
        expect(languages).not.toHaveProperty("x-default");
        expect(languages).not.toHaveProperty("zh-CN");
    });

    it("writes no x-default when no default language is given", () => {
        const entries = buildSitemap({
            publicUrl: "https://example.test",
            staticPaths: [],
            languages: ["zh-CN", "en-US"],
            articles: [],
        });
        expect(entries.some((e) => e.alternates?.languages && "x-default" in e.alternates.languages)).toBe(false);
    });
});

