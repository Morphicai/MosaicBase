import {
    DEFAULT_LANGUAGE,
    isLocaleExempt,
    localeFromParams,
    localeFromPathname,
    localHref,
} from "../locale";

/**
 * 语言前缀的判定与站内链接的语言化（任务 5.1 / 5.2 / 5.6）。
 *
 * 这些判断在 `proxy.ts` 里决定「要不要 301」、在页面里决定「链接指向哪里」，
 * 两处都用同一份实现，所以直接测这一份即可覆盖两条路径的判据。
 */
describe("locale prefix detection", () => {
    it("recognizes a language segment at the start of the path", () => {
        expect(localeFromPathname("/zh-CN")).toBe("zh-CN");
        expect(localeFromPathname("/en-US/blog/post")).toBe("en-US");
    });

    it("treats an unprefixed public path as having no language", () => {
        expect(localeFromPathname("/")).toBeNull();
        expect(localeFromPathname("/blog")).toBeNull();
        // 长于语言代码的第一段不是语言。
        expect(localeFromPathname("/blogging")).toBeNull();
        expect(localeFromPathname("/docs/getting-started")).toBeNull();
    });

    it("falls back to the default language for an unusable route parameter", () => {
        expect(localeFromParams("en-US")).toBe("en-US");
        expect(localeFromParams(undefined)).toBe(DEFAULT_LANGUAGE);
        expect(localeFromParams("not-a-language")).toBe(DEFAULT_LANGUAGE);
        expect(localeFromParams("zh-cn")).toBe(DEFAULT_LANGUAGE);
    });
});

describe("locale redirect exemptions", () => {
    it("exempts API, account, console and asset paths from the language prefix", () => {
        for (const path of [
            "/api/public/site",
            "/auth/callback",
            "/profile",
            "/console-api/core/site",
            "/console-ui/site",
            "/sitemap.xml",
            "/robots.txt",
            "/_next/static/chunk.js",
            "/logo.svg",
        ]) {
            expect(isLocaleExempt(path)).toBe(true);
        }
    });

    it("does not exempt ordinary public pages", () => {
        for (const path of ["/", "/blog", "/blog/some-post", "/docs"]) {
            expect(isLocaleExempt(path)).toBe(false);
        }
    });
});

describe("localHref", () => {
    it("prefixes site paths with the current language", () => {
        expect(localHref("/", "en-US")).toBe("/en-US");
        expect(localHref("/blog", "en-US")).toBe("/en-US/blog");
        expect(localHref("/blog/post", "zh-CN")).toBe("/zh-CN/blog/post");
    });

    it("leaves already-prefixed paths alone", () => {
        expect(localHref("/en-US/blog", "zh-CN")).toBe("/en-US/blog");
    });

    it("does not touch external links, protocols or exempt paths", () => {
        expect(localHref("https://example.com/blog", "en-US")).toBe("https://example.com/blog");
        expect(localHref("mailto:hi@example.com", "en-US")).toBe("mailto:hi@example.com");
        expect(localHref("tel:+123", "en-US")).toBe("tel:+123");
        // 双斜杠是协议相对地址，不是站内路径。
        expect(localHref("//cdn.example.com/x", "en-US")).toBe("//cdn.example.com/x");
    });
});
