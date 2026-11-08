import {
    alternatesForPath,
    getAlternates,
    registerAlternates,
    subscribeAlternates,
    switchLanguageTarget,
    switchLinks,
} from "../language-alternates";

/**
 * 文章页登记各语言译文 slug、页头语言切换读取（P1）。
 * 这个包的 Jest 是 node 环境，没有 DOM：这里直接测登记处与切换链接的纯逻辑，
 * 挂载 / 卸载时的登记与撤销由 LanguageAlternates 的测试覆盖。
 */
const ARTICLE = "/zh-CN/blog/hello";
const SLUGS = { "zh-CN": "hello", "en-US": "greetings" };

afterEach(() => {
    // 每个用例收尾都不留登记，避免用例之间互相污染。
    const left = getAlternates();
    if (left) registerAlternates("/reset", {})();
});

describe("registry", () => {
    it("is empty until a page registers", () => {
        expect(getAlternates()).toBeNull();
    });

    it("holds the registration of the current page, with a stable snapshot", () => {
        const unregister = registerAlternates(ARTICLE, SLUGS);
        expect(getAlternates()).toEqual({ pathname: ARTICLE, slugs: SLUGS });
        expect(getAlternates()).toBe(getAlternates());
        unregister();
    });

    it("leaves nothing behind once the page unregisters", () => {
        const unregister = registerAlternates(ARTICLE, SLUGS);
        unregister();
        expect(getAlternates()).toBeNull();
        expect(alternatesForPath(getAlternates(), ARTICLE)).toBeNull();
    });

    it("unregistering twice is harmless", () => {
        const unregister = registerAlternates(ARTICLE, SLUGS);
        unregister();
        unregister();
        expect(getAlternates()).toBeNull();
    });

    it("a late cleanup of an earlier page does not wipe the page that registered after it", () => {
        const first = registerAlternates(ARTICLE, SLUGS);
        const second = registerAlternates("/en-US/blog/other", { "en-US": "other", "zh-CN": "qita" });
        first(); // 旧页面晚卸载
        expect(getAlternates()?.pathname).toBe("/en-US/blog/other");
        second();
        expect(getAlternates()).toBeNull();
    });

    it("notifies subscribers on register and on unregister, and stops after unsubscribe", () => {
        const listener = jest.fn();
        const unsubscribe = subscribeAlternates(listener);
        const unregister = registerAlternates(ARTICLE, SLUGS);
        expect(listener).toHaveBeenCalledTimes(1);
        unregister();
        expect(listener).toHaveBeenCalledTimes(2);
        unsubscribe();
        registerAlternates(ARTICLE, SLUGS)();
        expect(listener).toHaveBeenCalledTimes(2);
    });

    it("is not read for any other path, even if the cleanup was missed", () => {
        // 登记没被撤销（比如异常路径）：换了页面也读不到旧登记。
        registerAlternates(ARTICLE, SLUGS);
        expect(alternatesForPath(getAlternates(), ARTICLE)).toEqual(SLUGS);
        expect(alternatesForPath(getAlternates(), "/zh-CN/blog")).toBeNull();
        expect(alternatesForPath(getAlternates(), "/zh-CN")).toBeNull();
        expect(alternatesForPath(getAlternates(), "/zh-CN/blog/other")).toBeNull();
        expect(alternatesForPath(null, ARTICLE)).toBeNull();
    });
});

describe("switchLanguageTarget", () => {
    it("links to the translation's own slug, which may differ from this article's", () => {
        expect(switchLanguageTarget(ARTICLE, "en-US", SLUGS)).toBe("/en-US/blog/greetings");
        expect(switchLanguageTarget("/en-US/blog/greetings", "zh-CN", SLUGS)).toBe("/zh-CN/blog/hello");
    });

    it("encodes a non-ASCII translation slug once", () => {
        const encoded = encodeURIComponent("你好世界");
        expect(switchLanguageTarget("/en-US/blog/hi", "zh-CN", { "en-US": "hi", "zh-CN": "你好世界" })).toBe(
            `/zh-CN/blog/${encoded}`,
        );
        expect(switchLanguageTarget("/en-US/blog/hi", "zh-CN", { "en-US": "hi", "zh-CN": encoded })).toBe(
            `/zh-CN/blog/${encoded}`,
        );
    });

    it("returns null (hide the language) when there is no published translation", () => {
        expect(switchLanguageTarget(ARTICLE, "ja-JP", SLUGS)).toBeNull();
    });

    it("keeps today's behaviour on a page that registered nothing", () => {
        expect(switchLanguageTarget("/zh-CN", "en-US", null)).toBe("/en-US");
        expect(switchLanguageTarget("/zh-CN/blog", "en-US", null)).toBe("/en-US/blog");
        // 文章页水合之前也没有登记：先退回列表链接。
        expect(switchLanguageTarget(ARTICLE, "en-US", null)).toBe("/en-US/blog");
    });

    it("returns null on a page with no language prefix", () => {
        expect(switchLanguageTarget("/docs", "en-US", null)).toBeNull();
        expect(switchLanguageTarget("/docs", "en-US", SLUGS)).toBeNull();
    });
});

describe("switchLinks", () => {
    const enabled = ["zh-CN", "en-US", "ja-JP"];

    it("lists the current language as a name and each translated language as a link, hiding the rest", () => {
        expect(switchLinks(ARTICLE, enabled, SLUGS)).toEqual([
            { code: "zh-CN", href: null },
            { code: "en-US", href: "/en-US/blog/greetings" },
        ]);
    });

    it("shows every enabled language on a page without registration", () => {
        expect(switchLinks("/zh-CN/blog", enabled, null)).toEqual([
            { code: "zh-CN", href: null },
            { code: "en-US", href: "/en-US/blog" },
            { code: "ja-JP", href: "/ja-JP/blog" },
        ]);
        expect(switchLinks("/zh-CN", ["zh-CN", "en-US"], null)).toEqual([
            { code: "zh-CN", href: null },
            { code: "en-US", href: "/en-US" },
        ]);
    });

    it("ignores a translation in a language the site has not enabled", () => {
        const links = switchLinks(ARTICLE, ["zh-CN", "en-US"], { ...SLUGS, "ja-JP": "konnichiwa" });
        expect(links?.map((link) => link.code)).toEqual(["zh-CN", "en-US"]);
    });

    it("renders nothing when the article has no published translation at all", () => {
        expect(switchLinks(ARTICLE, enabled, { "zh-CN": "hello" })).toBeNull();
    });

    it("renders nothing without a language prefix or with a single enabled language", () => {
        expect(switchLinks("/docs", enabled, null)).toBeNull();
        expect(switchLinks("/zh-CN/blog", ["zh-CN"], null)).toBeNull();
        expect(switchLinks("/zh-CN/blog", [], null)).toBeNull();
    });
});
