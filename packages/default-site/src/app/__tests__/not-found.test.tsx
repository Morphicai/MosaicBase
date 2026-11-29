jest.mock('@mosaic-base/site-kit/server', () => ({
    publicSiteText: async (locale: string) => {
        const { publicSiteCopy } = jest.requireActual('@mosaic-base/site-contract');
        return Object.fromEntries(Object.entries(publicSiteCopy).map(([key, values]) => [key, (values as string[])[locale === 'zh-CN' ? 1 : 0]]));
    },
}));
jest.mock('@mosaic-base/site-kit/ui', () => ({ AppLink: 'a', SiteButton: 'span' }));
jest.mock('../../lib/request-locale', () => ({ getSitePresentation: async () => presentation }));
import type { ReactElement } from "react";

let presentation = { preference: { locale: "zh-CN", supportedLocales: ["en-US", "zh-CN"] }, language: "zh-CN" };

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

describe("NotFound", () => {
    it.each([
        ["en-US", "Page Not Found"],
        ["zh-CN", "页面未找到"],
    ])("uses configured copy for %s and always links to /", async (language, title) => {
        presentation = { ...presentation, preference: { ...presentation.preference, locale: language }, language };
        const html = await render();
        expect(html).toContain(title);
        expect(html).toContain('"href":"/"');
    });

    it("links to / even when site configuration is unavailable", async () => {
        presentation = { preference: { locale: "en-US", supportedLocales: [] }, language: "en-US" };
        const html = await render();
        expect(html).toContain('Page Not Found');
        expect(html).toContain('"href":"/"');
    });
});
