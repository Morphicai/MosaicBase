import { navItemsFromZoneRoutes, namespaceRoot } from "../nav";
import { uiText } from "../ui-text";

describe("nav: 注册数据驱动的全局导航", () => {
    it("命名空间根提取:跳过参数与通配开头的条目", () => {
        expect(namespaceRoot("/blog/*")).toBe("blog");
        expect(namespaceRoot("/docs")).toBe("docs");
        expect(namespaceRoot("/:locale/blog/*")).toBe("blog");
        expect(namespaceRoot("/*")).toBeNull();
        expect(namespaceRoot("/")).toBeNull();
    });

    it("已知命名空间根保持既有双语标签,第三方用 menuTitle 兜底", () => {
        const rows = [
            { key: "zone-blog", pathPattern: "/:locale/blog/*" },
            { key: "zone-docs", pathPattern: "/docs/*" },
            { key: "zone-x", pathPattern: "/third-party/*", menuTitle: "Third Party" },
            { key: "zone-y", pathPattern: "/untitled/*" },
        ];
        const zh = navItemsFromZoneRoutes(rows, uiText("zh-CN"));
        expect(zh.map((i) => [i.href, i.label])).toEqual([
            ["/blog", "博客"],
            ["/docs", "文档"],
            ["/third-party", "Third Party"],
            ["/untitled", "untitled"],
        ]);
        const en = navItemsFromZoneRoutes(rows, uiText("en-US"));
        expect(en.find((i) => i.href === "/blog")?.label).toBe("Blog");
    });

    it("随启停联动:只收启用注册;同根去重;按 sortOrder 排序", () => {
        const items = navItemsFromZoneRoutes(
            [
                { key: "b", pathPattern: "/blog/*", sortOrder: 20 },
                { key: "b-plain", pathPattern: "/blog/*" },
                { key: "a", pathPattern: "/products/*", sortOrder: 10 },
            ],
            uiText("en-US"),
        );
        expect(items.map((i) => i.href)).toEqual(["/products", "/blog"]);
    });
});
