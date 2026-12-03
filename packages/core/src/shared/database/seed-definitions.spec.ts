import { BOOTSTRAP_DATA_REVISION, SEED_DEFINITIONS, roleSeed, roleMenuSeed, categorySeed, serviceRegistrySeed, articleSeed, articleVersionSeed, publicSiteMessageSeed } from "./seed-definitions";
import { PLATFORM_CODES } from "@mosaic-base/platform-permissions";
import { AUTH_BOOTSTRAP_DEFINITION } from "./auth-bootstrap-definition";
import { defaultSiteConfig } from "@mosaic-base/site-contract";
import { builtinSubapps } from "../../system/service-ops/builtin-subapps.config";

describe("clean-install seed inventory", () => {
    const expectedRowsByTable: Record<string, number> = {
        op_sys_role: 7,
        op_sys_document: 0,
        op_sys_document_perm: 0,
    op_sys_role_menu: 80,
        op_sys_category: 6,
        op_sys_i18n_entry: publicSiteMessageSeed.rows.length,
        op_sys_article: 2,
        op_sys_article_version: 2,
        op_sys_dictionary_collection: 0,
        op_sys_dictionary: 0,
        op_sys_service_registry: 2,
    };

    it("documents the current clean installation template", () => {
        expect(BOOTSTRAP_DATA_REVISION).toBe("2026-11-30.1");
        expect(SEED_DEFINITIONS).toHaveLength(11);
        expect(Object.fromEntries(SEED_DEFINITIONS.map((definition) => [definition.table, definition.rows.length])))
            .toEqual(expectedRowsByTable);
        expect(serviceRegistrySeed.rows.map(row => row.key).sort()).toEqual(["mosaic-core", "mosaic-portal"]);
    });

    it("assigns a distinct icon to each starter role", () => {
        expect(Object.fromEntries(roleSeed.rows.map(({ name, icon }) => [name, icon]))).toEqual({
            "Administrator": "shield-check",
            "Content editor": "file-pen-line",
            "Read-only reviewer": "eye",
            "Operations": "server-cog",
            "Developer": "code-xml",
            "Product manager": "compass",
            "Growth marketer": "megaphone",
        });
    });

    it("uses only concrete Core permissions with separate job boundaries", () => {
        const known = new Set<string>(PLATFORM_CODES);
        const grants = (name: string) => roleMenuSeed.rows.filter(row => row.roleId === roleSeed.rows.find(role => role.name === name)?.id)
            .map(row => row.permissionCode);
        expect(roleMenuSeed.rows.every(row => known.has(row.permissionCode))).toBe(true);
        expect(new Set(roleMenuSeed.rows.map(row => `${row.roleId}/${row.permissionCode}`)).size).toBe(roleMenuSeed.rows.length);
        expect(roleSeed.rows.filter(role => grants(role.name).includes("platform:permission:write")).map(role => role.name)).toEqual(["Administrator"]);
        expect(grants("Operations")).toContain("platform:deploy:write");
        expect(grants("Operations")).not.toContain("platform:deploy:approve");
        expect(roleSeed.rows.filter(role => grants(role.name).includes("platform:messaging:read")).map(role => role.name))
            .toEqual(["Administrator", "Content editor", "Operations"]);
        expect(grants("Developer").every(code => code.endsWith(":read"))).toBe(true);
        expect(grants("Product manager").every(code => code.endsWith(":read"))).toBe(true);
        expect(grants("Read-only reviewer").every(code => code.endsWith(":read"))).toBe(true);
        expect(grants("Content editor")).toContain("platform:content:write");
        expect(grants("Growth marketer")).toContain("platform:short-link:write");
        for (const role of ["Content editor", "Growth marketer"]) {
            expect(grants(role).some(code => /^platform:(backup|secrets|service|role|user):/.test(code))).toBe(false);
        }
    });

    it("uses ordinary categories and puts the welcome article in Blog", () => {
        expect(categorySeed.rows.map(row => row.code)).toEqual(["blog", "announcements", "product", "research", "safety", "case-studies"]);
        expect(categorySeed.rows.every(row => !row.isBuiltIn)).toBe(true);
        expect(categorySeed.rows.map(row => row.icon)).toEqual(["book-open", "megaphone", "rocket", "flask-conical", "shield-check", "briefcase-business"]);
        const blog = categorySeed.rows.find(row => row.code === "blog")!;
        expect(articleSeed.rows.every(row => row.categoryId === blog.id)).toBe(true);
        expect(blog.translations).toMatchObject({ "en-US": { name: "Blog" }, "zh-CN": { name: "博客" } });
        expect(categorySeed.rows.every(row => row.translations["zh-CN"].description && row.translations["en-US"].description)).toBe(true);
        expect(publicSiteMessageSeed.rows).toContainEqual({ namespace: "portal", key: "nav.news", translations: { "en-US": "News", "zh-CN": "新闻" } });
    });

    it("does not bootstrap deferred business services, including when their addresses are configured", () => {
        const keys = ["PARTNER_SERVICE_BASE_URL", "MARKETING_SERVICE_BASE_URL", "ORDER_SERVICE_BASE_URL"];
        const previous = keys.map(key => process.env[key]);
        try {
            for (const key of keys) process.env[key] = "http://configured-service.example";
            expect(builtinSubapps()).toEqual([]);
            for (const key of ["partner-service", "marketing-service", "order-service"]) expect(serviceRegistrySeed.rows.map(row => row.key)).not.toContain(key);
        } finally {
            keys.forEach((key, index) => { if (previous[index] === undefined) delete process.env[key]; else process.env[key] = previous[index]; });
        }
    });

    it("uses English system metadata and new-site defaults without changing identity keys", () => {
        for (const row of [...roleSeed.rows, ...serviceRegistrySeed.rows]) {
            expect(row.name).not.toMatch(/[\u3400-\u9fff]/);
        }
        expect(AUTH_BOOTSTRAP_DEFINITION.identityDomain).toMatchObject({ domainKey: "default-client-users", name: "Default client user directory" });
        expect(AUTH_BOOTSTRAP_DEFINITION.realm).toMatchObject({ realmKey: "default-client", name: "Default client login" });
        expect(defaultSiteConfig()).toMatchObject({ defaultLanguage: "en-US", enabledLanguages: ["en-US", "zh-CN"] });
    });

    it("retains a Chinese welcome article and a separate English translation", () => {
        const chinese = articleSeed.rows.find(row => row.language === "zh-CN")!;
        const english = articleSeed.rows.find(row => row.language === "en-US")!;
        expect(chinese.translationGroup).toBe(english.translationGroup);
        expect(chinese.slug).toBe(english.slug);
        const chineseVersion = articleVersionSeed.rows.find(row => row.id === chinese.publishedVersionId)!;
        const englishVersion = articleVersionSeed.rows.find(row => row.id === english.publishedVersionId)!;
        expect(chineseVersion.title).toMatch(/^欢迎使用/);
        expect(chineseVersion.content).toContain("主要能力");
        expect(englishVersion.title).toMatch(/^Welcome to/);
        expect(englishVersion.content).toContain("Key Features");
        expect(englishVersion.content).not.toMatch(/[\u3400-\u9fff]/);
    });
});
