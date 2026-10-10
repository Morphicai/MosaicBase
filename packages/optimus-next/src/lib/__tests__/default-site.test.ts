import { defaultSiteConfig } from "@optimus/site-contract";
import { isContentPath } from "../locale";
import { STATIC_PATHS } from "../sitemap";

/**
 * 站点配置的默认值（门户在配置读不到时没有内置回退，新装站点的种子就是这份默认值）。
 * 默认链接必须指向门户真实提供的页面：有逐语言译文的内容页，或本站自带的模板页（/docs 等）。
 * 页头导航本身是固定的、不读配置，这里管的是首页按钮与页脚。
 */
describe("default site configuration links", () => {
    const config = defaultSiteConfig("https://example.test");
    const served = (href: string) => isContentPath(href) || STATIC_PATHS.includes(href);

    it.each(Object.keys(config.copy))("%s: every default link points at a page the portal serves", (language) => {
        const copy = config.copy[language];
        const links = [copy.home.action, ...copy.footer.links];
        expect(links.length).toBeGreaterThan(0);
        for (const link of links) expect({ href: link.href, served: served(link.href) }).toEqual({ href: link.href, served: true });
    });

    it("keeps the documentation reachable from the default home page and footer", () => {
        for (const copy of Object.values(config.copy)) {
            expect(copy.home.action.href).toBe("/docs/getting-started");
            expect(copy.footer.links.some((l) => l.href === "/docs")).toBe(true);
        }
    });
});
