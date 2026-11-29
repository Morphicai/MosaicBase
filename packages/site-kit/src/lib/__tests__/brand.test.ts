import { defaultSiteConfig, resolveSiteConfig } from "@mosaic-base/site-contract";
import { buildRootMetadata } from "../seo";

describe("platform identity and deployer branding", () => {
    it.each(["zh-CN", "en-US"])("uses the approved platform name for a fresh %s site", (language) => {
        const site = resolveSiteConfig(defaultSiteConfig(), language);
        expect(site.name).toBe("Mosaic Base");
        // 站点描述是简短介绍,不含平台品牌名 (与 name 分开管理,避免品牌出现在描述中)
        expect(site.description).toBeTruthy();
        expect(site.description).not.toContain("Mosaic");
        expect(buildRootMetadata(site).openGraph).toMatchObject({ siteName: "Mosaic Base" });
        expect(JSON.stringify(site)).not.toMatch(/"Mosaic"|"Mosaic Base CMS"/);
    });

    it("uses a deployer's name and logo in metadata without injecting the product brand", () => {
        const base = defaultSiteConfig("https://publisher.test");
        base.logoUrl = "/publisher.svg";
        base.copy["zh-CN"].name = "Publisher";
        const meta = buildRootMetadata(resolveSiteConfig(base, "zh-CN"));
        expect(meta.title).toEqual({ default: "Publisher", template: "%s | Publisher" });
        expect(meta.icons).toMatchObject({ icon: [{ url: "/publisher.svg" }] });
    });
});
