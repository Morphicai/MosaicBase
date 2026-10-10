/**
 * 文章页的 LanguageAlternates：挂载时登记、卸载 / 换页时撤销，不留陈旧登记。
 *
 * 与 HtmlLangSync 的测试一样，这里是 node 环境、没有 DOM：mock `usePathname`，并让
 * `useEffect` 立即执行、把返回的清理函数收集起来，由用例模拟"卸载"。真实浏览器里的
 * 软导航由端到端实测覆盖。
 */
import { alternatesForPath, getAlternates, switchLinks } from "../../../lib/language-alternates";

let pathname = "/zh-CN/blog/hello";
const cleanups: Array<() => void> = [];

jest.mock("next/navigation", () => ({ usePathname: () => pathname }));
jest.mock("react", () => ({
    ...jest.requireActual("react"),
    useEffect: (effect: () => void | (() => void)) => {
        const cleanup = effect();
        if (typeof cleanup === "function") cleanups.push(cleanup);
    },
}));

/** 渲染（即执行函数组件）并返回这一次的卸载函数。 */
async function mount(path: string, props: { current: string; slug: string; translations: { language: string; slug: string }[] }) {
    pathname = path;
    const before = cleanups.length;
    const { default: LanguageAlternates } = await import("../LanguageAlternates");
    expect(LanguageAlternates(props)).toBeNull();
    const own = cleanups.slice(before);
    return () => own.forEach((cleanup) => cleanup());
}

afterEach(() => {
    cleanups.splice(0).forEach((cleanup) => cleanup());
});

describe("LanguageAlternates", () => {
    const zhArticle = { current: "zh-CN", slug: "hello", translations: [{ language: "en-US", slug: "greetings" }] };

    it("registers this page's slugs per language on mount, the current language included", async () => {
        await mount("/zh-CN/blog/hello", zhArticle);
        expect(getAlternates()).toEqual({
            pathname: "/zh-CN/blog/hello",
            slugs: { "zh-CN": "hello", "en-US": "greetings" },
        });
    });

    it("makes the header switcher link to the translation and hide languages without one", async () => {
        await mount("/zh-CN/blog/hello", zhArticle);
        const slugs = alternatesForPath(getAlternates(), "/zh-CN/blog/hello");
        expect(switchLinks("/zh-CN/blog/hello", ["zh-CN", "en-US", "ja-JP"], slugs)).toEqual([
            { code: "zh-CN", href: null },
            { code: "en-US", href: "/en-US/blog/greetings" },
        ]);
    });

    it("clears the registration on unmount", async () => {
        const unmount = await mount("/zh-CN/blog/hello", zhArticle);
        unmount();
        expect(getAlternates()).toBeNull();
    });

    it("leaves no stale registration after navigating to a page that registers nothing", async () => {
        const unmount = await mount("/zh-CN/blog/hello", zhArticle);
        // 导航去博客列表：文章页卸载，列表页不登记。
        unmount();
        pathname = "/zh-CN/blog";
        expect(getAlternates()).toBeNull();
        expect(switchLinks("/zh-CN/blog", ["zh-CN", "en-US"], alternatesForPath(getAlternates(), "/zh-CN/blog"))).toEqual([
            { code: "zh-CN", href: null },
            { code: "en-US", href: "/en-US/blog" },
        ]);
    });

    it("keeps only the newest page when navigating from one article to another, whatever the cleanup order", async () => {
        const unmountA = await mount("/zh-CN/blog/hello", zhArticle);
        const unmountB = await mount("/zh-CN/blog/second", {
            current: "zh-CN",
            slug: "second",
            translations: [{ language: "en-US", slug: "the-second" }],
        });
        unmountA(); // 先登记的页面晚卸载
        expect(getAlternates()?.pathname).toBe("/zh-CN/blog/second");
        expect(alternatesForPath(getAlternates(), "/zh-CN/blog/hello")).toBeNull();
        unmountB();
        expect(getAlternates()).toBeNull();
    });
});
