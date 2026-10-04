import type { MetadataRoute } from "next";
import { getSite, siteUrl } from "../lib/public-content";
export const dynamic = "force-dynamic";
export default async function robots(): Promise<MetadataRoute.Robots> {
    const site = await getSite();
    return {
        rules: {
            userAgent: "*",
            allow: ["/", "/blog/"],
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
            ],
        },
        sitemap: siteUrl(site, "/sitemap.xml"),
        host: site.publicUrl,
    };
}
