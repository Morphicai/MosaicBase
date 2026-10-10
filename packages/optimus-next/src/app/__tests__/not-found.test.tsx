jest.mock('../../lib/cms-text', () => ({ cmsText: async () => () => undefined, resolvePortalText: (_cms: unknown, ui: unknown) => ui }));
/**
 * 404 页：文案与"返回首页"链接都跟着访客的语言（P2）。
 * mock `next/headers` 给出 proxy 写入的 `x-optimus-locale`，mock 站点配置读取。
 */
import type { ReactElement } from "react";

let locale: string | null = null;
let site: { language: string; enabledLanguages: string[] } | null = {
    language: "zh-CN",
    enabledLanguages: ["zh-CN", "en-US"],
};
const getChromeSite = jest.fn(async () => site);

jest.mock("next/headers", () => ({
    headers: async () => ({ get: (name: string) => (name === "x-optimus-locale" ? locale : null) }),
}));
jest.mock("../../lib/site-chrome", () => ({ getChromeSite: (...args: unknown[]) => (getChromeSite as any)(...args) }));

/** 把元素树压成文本：只保留 props（`type` 是组件对象，含循环引用，不序列化）。 */
function flatten(node: unknown): string {
    if (node === null || node === undefined || typeof node === "boolean") return "";
    if (typeof node === "string" || typeof node === "number") return String(node);
    if (Array.isArray(node)) return node.map(flatten).join("");
    const element = node as ReactElement<Record<string, unknown>>;
    const { children, href } = element.props;
    return `${typeof href === "string" ? `"href":"${href}"` : ""}${flatten(children)}`;
}

async function render() {
    const { default: NotFound } = await import("../not-found");
    return flatten(await NotFound());
}

beforeEach(() => {
    locale = null;
    site = { language: "zh-CN", enabledLanguages: ["zh-CN", "en-US"] };
    getChromeSite.mockClear();
});

describe("NotFound", () => {
    it("speaks English and links home under /en-US for an English visitor", async () => {
        locale = "en-US";
        const html = await render();
        expect(html).toContain("Page Not Found");
        expect(html).toContain("Back to Home");
        expect(html).toContain('"href":"/en-US"');
        expect(getChromeSite).toHaveBeenCalledWith("en-US");
    });

    it("speaks Chinese and links home under /zh-CN for a Chinese visitor", async () => {
        locale = "zh-CN";
        const html = await render();
        expect(html).toContain("页面未找到");
        expect(html).toContain("返回首页");
        expect(html).toContain('"href":"/zh-CN"');
    });

    it("uses the site's default language when the path carries no language", async () => {
        site = { language: "en-US", enabledLanguages: ["zh-CN", "en-US"] };
        const html = await render();
        expect(html).toContain("Page Not Found");
        expect(html).toContain('"href":"/en-US"');
    });

    it("does not point home at a language prefix the site has not enabled", async () => {
        locale = "ja-JP";
        const html = await render();
        expect(html).toContain('"href":"/zh-CN"');
        expect(html).not.toContain("/ja-JP");
    });

    it("falls back to a plain / link when the site configuration cannot be read", async () => {
        site = null;
        const html = await render();
        expect(html).toContain('"href":"/"');
        expect(html).toContain("Page Not Found");
    });
});
