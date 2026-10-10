import { defaultSiteConfig } from "@optimus/site-contract";
import { isContentPath } from "../locale";

/**
 * 站点配置的默认值（门户在配置读不到时没有任何内置回退，新装站点的种子就是这份默认值）。
 * 导航、页脚和首页 CTA 不能把访客送去中英混杂的模板页（/docs、/products……），
 * 只能指向有逐语言译文的内容页：首页与博客。
 */
describe("default site configuration links", () => {
    const config = defaultSiteConfig("https://example.test");

    it.each(Object.keys(config.copy))("%s: navigation, footer and CTA only point at content pages", (language) => {
        const copy = config.copy[language];
        const links = [copy.home.action, ...copy.navigation, ...copy.footer.links];
        expect(links.length).toBeGreaterThan(0);
        for (const link of links) {
            expect(isContentPath(link.href)).toBe(true);
            expect(link.href).not.toMatch(/^\/(docs|pricing|products|use-cases)(\/|$)/);
        }
    });

    it("sends the primary call to action to the blog", () => {
        for (const copy of Object.values(config.copy)) {
            expect(copy.home.action.href).toBe("/blog");
        }
    });
});
