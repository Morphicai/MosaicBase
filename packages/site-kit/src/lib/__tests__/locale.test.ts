import { legacyContentPath, isContentPath,
    isLanguageSegment,
    languageFromPathname,
    localHref,
    stripLanguage,
    withLanguage, switchLanguageHref, nativeLanguageName, articlePath, pickServedLanguage } from "../locale";

/**
 * 语言前缀的判定（portal-content-rendering：内容驱动的公开页面使用语言前缀 URL）。
 *
 * 这些函数同时决定 `proxy.ts` 要不要按默认语言重定向、页面里的站内链接要不要加前缀，
 * 所以这里覆盖的就是那两处的判据。
 */
describe("language segment", () => {
    it("accepts the region-qualified form only", () => {
        expect(isLanguageSegment("zh-CN")).toBe(true);
        expect(isLanguageSegment("en-US")).toBe(true);
        // 单独的两个字母容易与普通路由冲突，URL 方案不支持。
        expect(isLanguageSegment("zh")).toBe(false);
        expect(isLanguageSegment("zh-cn")).toBe(false);
        expect(isLanguageSegment("blog")).toBe(false);
        expect(isLanguageSegment("")).toBe(false);
        expect(isLanguageSegment(undefined)).toBe(false);
    });

    it("reads the language from the first path segment", () => {
        expect(languageFromPathname("/zh-CN")).toBe("zh-CN");
        expect(languageFromPathname("/en-US/blog/post")).toBe("en-US");
        expect(languageFromPathname("/")).toBeNull();
        expect(languageFromPathname("/blog")).toBeNull();
        // 语言只看第一段，后面段落里出现语言形状不算。
        expect(languageFromPathname("/blog/en-US")).toBeNull();
    });

    it("strips the prefix and keeps at least a slash", () => {
        expect(stripLanguage("/en-US")).toBe("/");
        expect(stripLanguage("/en-US/blog")).toBe("/blog");
        expect(stripLanguage("/en-US/blog/a/b")).toBe("/blog/a/b");
        expect(stripLanguage("/blog")).toBe("/blog");
        expect(stripLanguage("")).toBe("/");
    });
});

describe("content paths are an allow-list", () => {
    it("recognises the home page and the blog, and nothing else", () => {
        for (const path of ["/", "", "/blog", "/blog/some-post", "/blog/a/b"]) {
            expect(isContentPath(path)).toBe(true);
        }
    });

    it("does not recognise anything that was not listed", () => {
        // 新增的静态路由默认就不会被识别：漏登记只是少一个重定向。
        for (const path of [
            "/products",
            "/use-cases",
            "/pricing",
            "/docs/getting-started",
            "/auth/callback",
            "/profile",
            "/api/public/site",
            "/sitemap.xml",
            "/robots.txt",
            "/_next/static/chunk.js",
            "/logo.png",
            "/blogging", // 以 blog 开头但不是 blog
            "/blogs",
        ]) {
            expect(isContentPath(path)).toBe(false);
        }
    });

    it("does not treat an already-prefixed path as a content path to redirect", () => {
        expect(isContentPath("/en-US")).toBe(false);
        expect(isContentPath("/en-US/blog")).toBe(false);
    });
});

describe("withLanguage", () => {
    it("prefixes content paths", () => {
        expect(withLanguage("/", "en-US")).toBe("/en-US");
        expect(withLanguage("", "en-US")).toBe("/en-US");
        expect(withLanguage("/blog", "zh-CN")).toBe("/zh-CN/blog");
        expect(withLanguage("/blog/post", "zh-CN")).toBe("/zh-CN/blog/post");
    });

    it("leaves other paths alone", () => {
        expect(withLanguage("/products", "en-US")).toBe("/products");
        expect(withLanguage("/en-US/blog", "zh-CN")).toBe("/en-US/blog");
    });
});

describe("localHref", () => {
    it("prefixes in-site content links with the current language", () => {
        expect(localHref("/", "en-US")).toBe("/en-US");
        expect(localHref("/blog", "en-US")).toBe("/en-US/blog");
        expect(localHref("/blog/post", "zh-CN")).toBe("/zh-CN/blog/post");
    });

    it("keeps the query string and the hash", () => {
        expect(localHref("/blog?page=2", "en-US")).toBe("/en-US/blog?page=2");
        expect(localHref("/blog#top", "en-US")).toBe("/en-US/blog#top");
        expect(localHref("/?a=1#x", "en-US")).toBe("/en-US?a=1#x");
    });

    it("leaves already-prefixed links alone", () => {
        expect(localHref("/en-US/blog", "zh-CN")).toBe("/en-US/blog");
    });

    it("leaves pages that have no translation alone", () => {
        expect(localHref("/products", "en-US")).toBe("/products");
        expect(localHref("/docs/installation", "en-US")).toBe("/docs/installation");
        expect(localHref("/profile", "en-US")).toBe("/profile");
    });

    it("does not touch external links, protocols, anchors or protocol-relative URLs", () => {
        expect(localHref("https://example.com/blog", "en-US")).toBe("https://example.com/blog");
        expect(localHref("http://example.com", "en-US")).toBe("http://example.com");
        expect(localHref("mailto:hi@example.com", "en-US")).toBe("mailto:hi@example.com");
        expect(localHref("tel:+123", "en-US")).toBe("tel:+123");
        expect(localHref("#section", "en-US")).toBe("#section");
        // 双斜杠是协议相对地址，不是站内路径。
        expect(localHref("//cdn.example.com/x", "en-US")).toBe("//cdn.example.com/x");
    });
});

describe("switchLanguageHref", () => {
    it("keeps the same page when switching language on the home page and the blog list", () => {
        expect(switchLanguageHref("/zh-CN", "en-US")).toBe("/en-US");
        expect(switchLanguageHref("/zh-CN/blog", "en-US")).toBe("/en-US/blog");
    });

    it("goes to the blog list from an article, because a translation's slug may differ", () => {
        expect(switchLanguageHref("/zh-CN/blog/hello-world", "en-US")).toBe("/en-US/blog");
        expect(switchLanguageHref("/zh-CN/blog/中文标题", "en-US")).toBe("/en-US/blog");
    });

    it("does not carry the query string over", () => {
        expect(switchLanguageHref("/zh-CN/blog?page=3&category=x", "en-US")).toBe("/en-US/blog");
    });

    it("returns null where there is nothing to switch: a page without a language", () => {
        expect(switchLanguageHref("/products", "en-US")).toBeNull();
        expect(switchLanguageHref("/docs/getting-started", "en-US")).toBeNull();
        expect(switchLanguageHref("/", "en-US")).toBeNull();
    });
});

describe("nativeLanguageName", () => {
    it("names a language in that language, from the fixed table (deterministic across runtimes)", () => {
        expect(nativeLanguageName("en-US")).toBe("English (United States)");
        expect(nativeLanguageName("zh-CN")).toBe("中文（中国）");
    });

    it("falls back to the code for languages outside the table", () => {
        expect(nativeLanguageName("not a language")).toBe("not a language");
        expect(nativeLanguageName("ja-JP")).toBe("ja-JP");
    });
});

describe("articlePath", () => {
    it("builds the unprefixed article path", () => {
        expect(articlePath("hello-world")).toBe("/blog/hello-world");
    });

    it("encodes a non-ASCII slug exactly once, whether or not it arrives encoded", () => {
        const encoded = encodeURIComponent("中文标题");
        expect(articlePath("中文标题")).toBe(`/blog/${encoded}`);
        expect(articlePath(encoded)).toBe(`/blog/${encoded}`);
    });

    it("does not throw on a malformed percent sequence", () => {
        expect(articlePath("100%")).toBe("/blog/100%25");
    });

    it("takes a language prefix through localHref", () => {
        expect(localHref(articlePath("greetings"), "en-US")).toBe("/en-US/blog/greetings");
    });
});

describe("pickServedLanguage", () => {
    it("uses the requested language when the site has it enabled", () => {
        expect(pickServedLanguage("en-US", ["zh-CN", "en-US"], "zh-CN")).toBe("en-US");
    });

    it("falls back when the requested language is not enabled or absent", () => {
        expect(pickServedLanguage("ja-JP", ["zh-CN", "en-US"], "zh-CN")).toBe("zh-CN");
        expect(pickServedLanguage(undefined, ["zh-CN", "en-US"], "zh-CN")).toBe("zh-CN");
        expect(pickServedLanguage(null, undefined, "en-US")).toBe("en-US");
    });

    it("is undefined when there is nothing to pick, e.g. the site configuration could not be read", () => {
        expect(pickServedLanguage("en-US", undefined, undefined)).toBeUndefined();
        expect(pickServedLanguage(undefined, [], "")).toBeUndefined();
    });
});

describe("legacyContentPath", () => {
    it("maps the retired /news routes onto the blog, keeping the slug", () => {
        expect(legacyContentPath("/news")).toBe("/blog");
        expect(legacyContentPath("/news/")).toBe("/blog");
        expect(legacyContentPath("/news/hello-world")).toBe("/blog/hello-world");
        expect(legacyContentPath("/news/a/b")).toBe("/blog/a/b");
    });

    it("ignores everything else, including look-alike prefixes and language-prefixed paths", () => {
        for (const path of ["/", "/blog", "/newsletter", "/newsroom/x", "/zh-CN/news", "/docs/news"]) {
            expect(legacyContentPath(path)).toBeNull();
        }
    });
});
