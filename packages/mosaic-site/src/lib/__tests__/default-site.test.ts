import { defaultSiteConfig } from "@mosaic-base/site-contract";

/**
 * 站点配置的默认值（门户在配置读不到时没有内置回退，新装站点的种子就是这份默认值）。
 * 站点配置收敛为「通用七字段」，Persistent 的网站默认不再包含首页/页脚内容:
 * 那些归【内容层】，由动态/字典管理，与站点配置基层区分。
 */
describe("default site configuration (slim)", () => {
    const config = defaultSiteConfig("https://example.test");

    it("ships both baseline languages with slim copy fields", () => {
        for (const language of ["zh-CN", "en-US"]) {
            const copy = config.copy[language];
            expect(copy).toBeDefined();
            expect(copy.name).toBeTruthy();
            expect(typeof copy.description).toBe("string");
            expect(copy.seo).toBeDefined();
            // 已经不再包含首页/页脚/导航——这些归内容层,不属于站点配置。
            expect(copy).not.toHaveProperty("home");
            expect(copy).not.toHaveProperty("footer");
            expect(copy).not.toHaveProperty("navigation");
        }
    });

    it("top-level neutral fields only (no homepage content)", () => {
        expect(config.publicUrl).toMatch(/^https?:\/\//);
        expect(config.defaultLanguage).toBe("en-US");
        expect(config.enabledLanguages).toContain("zh-CN");
        expect(config.enabledLanguages).toContain("en-US");
        expect(config.seo).toBeDefined();
        expect(typeof config.seo.imageUrl === "string" || config.seo.imageUrl === null).toBe(true);
        expect(config).not.toHaveProperty("home");
        expect(config).not.toHaveProperty("footer");
        expect(config).not.toHaveProperty("navigation");
    });
});
