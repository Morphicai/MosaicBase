import { primaryNav } from "../primary-nav";
import { localHref } from "../locale";
import { uiText } from "../ui-text";

describe("primaryNav: the fixed header navigation", () => {
    it("is always the same four links in the original order, whatever the site configuration says", () => {
        expect(primaryNav(uiText("en-US")).map((l) => l.href)).toEqual(["/products", "/use-cases", "/blog", "/docs"]);
        expect(primaryNav(uiText("zh-CN")).map((l) => l.href)).toEqual(["/products", "/use-cases", "/blog", "/docs"]);
    });

    it("labels follow the page language, with the built-in text", () => {
        expect(primaryNav(uiText("en-US")).map((l) => l.label)).toEqual(["Products", "Use Cases", "Blog", "Docs"]);
        expect(primaryNav(uiText("zh-CN")).map((l) => l.label)).toEqual(["产品", "使用场景", "博客", "文档"]);
    });

    it("an enabled language without built-in text gets English labels, not empty ones", () => {
        expect(primaryNav(uiText("ja-JP")).map((l) => l.label)).toEqual(["Products", "Use Cases", "Blog", "Docs"]);
    });

    it("only the CMS-backed blog link takes the language prefix; the template pages stay where they are", () => {
        const hrefs = primaryNav(uiText("en-US")).map((l) => localHref(l.href, "en-US"));
        expect(hrefs).toEqual(["/products", "/use-cases", "/en-US/blog", "/docs"]);
    });
});
