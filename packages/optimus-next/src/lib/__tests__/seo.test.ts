import { defaultSiteConfig, resolveSiteConfig } from "@mosaic-base/site-contract";
import { buildPageMetadata, buildRootMetadata, ogLocale } from "../seo";

const config = defaultSiteConfig("https://example.test");
const site = (language: string, patch: Record<string, unknown> = {}) => ({
    ...resolveSiteConfig(config, language),
    ...patch,
});

describe("ogLocale", () => {
    it("writes a language the Open Graph way", () => {
        expect(ogLocale("en-US")).toBe("en_US");
        expect(ogLocale("zh-CN")).toBe("zh_CN");
    });
});

describe("buildRootMetadata", () => {
    it("takes name, description, base URL and the title template from the site configuration", () => {
        const meta = buildRootMetadata(site("en-US"));
        expect(meta.metadataBase?.toString()).toBe("https://example.test/");
        expect(meta.title).toEqual({ default: "Mosaic Base", template: "%s | Mosaic Base" });
        expect(meta.description).toBe("A self-hosted application platform with shared identity, permissions, service integration and built-in content management.");
        expect(meta.openGraph).toMatchObject({ siteName: "Mosaic Base", locale: "en_US", type: "website" });
    });

    it("prefers the configured SEO title and description", () => {
        const base = site("en-US");
        const meta = buildRootMetadata({ ...base, seo: { ...base.seo, title: "Custom title", description: "Custom text" } });
        expect(meta.title).toEqual({ default: "Custom title", template: "%s | Mosaic Base" });
        expect(meta.description).toBe("Custom text");
    });

    it("has no social image when none is configured, rather than a broken one", () => {
        const meta = buildRootMetadata(site("en-US"));
        expect(meta.openGraph).not.toHaveProperty("images");
        expect(meta.twitter).toMatchObject({ card: "summary" });
        expect(meta.twitter).not.toHaveProperty("images");
    });

    it("uses the configured social image", () => {
        const base = site("en-US");
        const meta = buildRootMetadata({ ...base, seo: { ...base.seo, imageUrl: "/share.png" } });
        expect(meta.openGraph?.images).toEqual([{ url: "/share.png" }]);
        expect(meta.twitter).toMatchObject({ card: "summary_large_image", images: ["/share.png"] });
    });

    it("carries no product name, title or base URL when the configuration could not be read", () => {
        const meta = buildRootMetadata(null);
        expect(meta.title).toBeUndefined();
        expect(meta.description).toBeUndefined();
        expect(meta.metadataBase).toBeUndefined();
        expect(JSON.stringify(meta)).not.toMatch(/Optimus|Morphix/); // 站点元信息不含产品品牌名，已改为只含部署者的站点名
    });

    it("never declares a canonical of its own: that belongs to each page", () => {
        expect(buildRootMetadata(site("en-US")).alternates).toBeUndefined();
    });
});

describe("buildPageMetadata", () => {
    const home = (extra = {}) =>
        buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/",
            languages: [
                { language: "zh-CN", path: "/" },
                { language: "en-US", path: "/" },
            ],
            ...extra,
        });

    it("points the canonical at this page in this language", () => {
        expect(home().alternates?.canonical).toBe("/en-US");
        expect(home().openGraph).toMatchObject({ url: "/en-US", locale: "en_US" });
    });

    it("declares an hreflang entry per given language, each at its own prefixed URL", () => {
        expect(home().alternates?.languages).toEqual({ "zh-CN": "/zh-CN", "en-US": "/en-US" });
    });

    it("declares nothing for a language that was not given, e.g. an unpublished translation", () => {
        const meta = buildPageMetadata({
            site: site("zh-CN"),
            locale: "zh-CN",
            path: "/blog/only-chinese",
            languages: [{ language: "zh-CN", path: "/blog/only-chinese" }],
        });
        expect(meta.alternates?.languages).toEqual({ "zh-CN": "/zh-CN/blog/only-chinese" });
    });

    it("uses each translation's own slug in its hreflang URL", () => {
        const meta = buildPageMetadata({
            site: site("zh-CN"),
            locale: "zh-CN",
            path: "/blog/hello",
            languages: [
                { language: "zh-CN", path: "/blog/hello" },
                { language: "en-US", path: "/blog/greetings" },
            ],
        });
        expect(meta.alternates?.languages).toEqual({
            "zh-CN": "/zh-CN/blog/hello",
            "en-US": "/en-US/blog/greetings",
        });
        expect(meta.openGraph).toMatchObject({ alternateLocale: ["en_US"] });
    });

    it("keeps the query in the canonical but declares no hreflang for a filtered or later page", () => {
        const meta = buildPageMetadata({ site: site("en-US"), locale: "en-US", path: "/blog?page=2", languages: [] });
        expect(meta.alternates?.canonical).toBe("/en-US/blog?page=2");
        expect(meta.alternates?.languages).toBeUndefined();
    });

    it("encodes a non-ASCII slug once", () => {
        const slug = encodeURIComponent("中文标题");
        const meta = buildPageMetadata({ site: site("zh-CN"), locale: "zh-CN", path: `/blog/${slug}`, languages: [] });
        expect(meta.alternates?.canonical).toBe(`/zh-CN/blog/${slug}`);
    });

    it("uses the URL's own language for the canonical even when the copy fell back to the default language", () => {
        // ja-JP 已启用但没有文案：站点配置回退成默认语言（zh-CN），页面 URL 仍是 /ja-JP。
        const fallback = site("zh-CN", { copyMissing: true });
        const meta = buildPageMetadata({ site: fallback, locale: "ja-JP", path: "/", languages: [] });
        expect(meta.alternates?.canonical).toBe("/ja-JP");
    });

    it("keeps a fallback-copy page out of the index", () => {
        const fallback = site("zh-CN", { copyMissing: true });
        const meta = buildPageMetadata({ site: fallback, locale: "ja-JP", path: "/", languages: [] });
        expect(meta.robots).toEqual({ index: false, follow: true });
        expect(home().robots).toBeUndefined();
    });

    it("sets the page title and description, falling back to the site's", () => {
        expect(home().title).toBeUndefined();
        expect(home().description).toBe("A self-hosted application platform with shared identity, permissions, service integration and built-in content management.");
        const meta = buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/blog/x",
            languages: [],
            title: "Hello, world",
            description: "An article",
            type: "article",
        });
        expect(meta.title).toBe("Hello, world");
        expect(meta.description).toBe("An article");
        expect(meta.openGraph).toMatchObject({ type: "article", title: "Hello, world", description: "An article" });
    });

    it("prefers a page image over the site's", () => {
        const meta = buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/blog/x",
            languages: [],
            image: "/api/proxy/file/cover.png",
        });
        expect(meta.openGraph?.images).toEqual([{ url: "/api/proxy/file/cover.png" }]);
    });
});

describe("buildPageMetadata: x-default", () => {
    const article = (languages: { language: string; path: string }[], extra = {}) =>
        buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/blog/greetings",
            languages,
            defaultLanguage: "zh-CN",
            ...extra,
        });

    it("points x-default at the default language's version on the home page", () => {
        const meta = buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/",
            languages: [
                { language: "zh-CN", path: "/" },
                { language: "en-US", path: "/" },
            ],
            defaultLanguage: "zh-CN",
        });
        expect(meta.alternates?.languages).toEqual({ "zh-CN": "/zh-CN", "en-US": "/en-US", "x-default": "/zh-CN" });
    });

    it("points x-default at the default-language translation's own slug when it is published", () => {
        const meta = article([
            { language: "en-US", path: "/blog/greetings" },
            { language: "zh-CN", path: "/blog/hello" },
        ]);
        expect(meta.alternates?.languages).toEqual({
            "en-US": "/en-US/blog/greetings",
            "zh-CN": "/zh-CN/blog/hello",
            "x-default": "/zh-CN/blog/hello",
        });
    });

    it("points x-default at the article itself when the current article is in the default language", () => {
        const meta = buildPageMetadata({
            site: site("zh-CN"),
            locale: "zh-CN",
            path: "/blog/hello",
            languages: [
                { language: "zh-CN", path: "/blog/hello" },
                { language: "en-US", path: "/blog/greetings" },
            ],
            defaultLanguage: "zh-CN",
        });
        expect(meta.alternates?.languages?.["x-default"]).toBe("/zh-CN/blog/hello");
    });

    it("omits x-default when the default language is not among the published versions", () => {
        // 三种语言的站点：只有 ja-JP 与 en-US 两个版本发布了，默认语言 zh-CN 没有这篇。
        const meta = article(
            [
                { language: "en-US", path: "/blog/greetings" },
                { language: "ja-JP", path: "/blog/konnichiwa" },
            ],
        );
        expect(meta.alternates?.languages).toEqual({
            "en-US": "/en-US/blog/greetings",
            "ja-JP": "/ja-JP/blog/konnichiwa",
        });
        expect(meta.alternates?.languages).not.toHaveProperty("x-default");
    });

    it("omits x-default when no default language is given, and when there are no alternates at all", () => {
        const meta = buildPageMetadata({
            site: site("en-US"),
            locale: "en-US",
            path: "/",
            languages: [
                { language: "zh-CN", path: "/" },
                { language: "en-US", path: "/" },
            ],
        });
        expect(meta.alternates?.languages).not.toHaveProperty("x-default");
        expect(article([]).alternates?.languages).toBeUndefined();
    });

    it("never invents a language that was not given", () => {
        const languages = article([
            { language: "en-US", path: "/blog/greetings" },
            { language: "zh-CN", path: "/blog/hello" },
        ]).alternates?.languages as Record<string, string>;
        expect(Object.keys(languages).sort()).toEqual(["en-US", "x-default", "zh-CN"]);
    });
});

describe("buildPageMetadata: noindex", () => {
    const site = { name: "S", description: "", publicUrl: "https://example.test", language: "zh-CN", enabledLanguages: ["zh-CN"], copyMissing: false, seo: { title: "", description: "", imageUrl: "" } } as any;
    it("marks a page noindex (still followable) when asked, e.g. search results", () => {
        const meta = buildPageMetadata({ site, locale: "zh-CN", path: "/blog", languages: [], noindex: true });
        expect(meta.robots).toEqual({ index: false, follow: true });
    });
    it("leaves normal pages indexable", () => {
        const meta = buildPageMetadata({ site, locale: "zh-CN", path: "/blog", languages: [] });
        expect(meta.robots).toBeUndefined();
    });
});
