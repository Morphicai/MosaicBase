import type { MetadataRoute } from "next";
import { getSite, siteUrl } from "../lib/public-content";
import { DEFAULT_LANGUAGE } from "../lib/locale";
export const dynamic = "force-dynamic";
export default async function robots(): Promise<MetadataRoute.Robots> {
    const site = await getSite(DEFAULT_LANGUAGE);
    // 允许项按站点声明的语言逐个列出——只写 "/" 与 "/blog/" 会让带语言段的
    // 真实地址落在默认规则之外。
    const languages = site.enabledLanguages.length
        ? site.enabledLanguages
        : [DEFAULT_LANGUAGE];
    return {
        rules: {
            userAgent: "*",
            allow: languages.flatMap((code) => [`/${code}`, `/${code}/blog/`]),
            disallow: [
                "/api/",
                "/auth/",
                "/profile",
                "/debug-login",
                "/api-test",
                "/business-demo",
                "/design-system-demo",
                "/components/",
                "/examples/",
                "/console-api/",
                "/console-ui/",
            ],
        },
        sitemap: siteUrl(site, "/sitemap.xml"),
        host: site.publicUrl,
    };
}
