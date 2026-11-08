import { BOOTSTRAP_DATA_REVISION, SEED_DEFINITIONS, roleSeed, serviceRegistrySeed, articleSeed, articleVersionSeed } from "./seed-definitions";
import { AUTH_BOOTSTRAP_DEFINITION } from "./auth-bootstrap-definition";
import { defaultSiteConfig } from "@mosaic-base/site-contract";
import { builtinSubapps } from "../../system/service-ops/builtin-subapps.config";

describe("clean-install seed inventory", () => {
    const expectedRowsByTable: Record<string, number> = {
        op_sys_role: 3,
        op_sys_document: 0,
        op_sys_document_perm: 0,
        op_sys_role_menu: 72,
        op_sys_category: 3,
        op_sys_article: 2,
        op_sys_article_version: 2,
        op_sys_dictionary_collection: 0,
        op_sys_dictionary: 0,
        op_sys_service_registry: 4,
    };

    it("documents the current 10-table, 86-row template", () => {
        expect(BOOTSTRAP_DATA_REVISION).toBe("2026-11-08.1");
        expect(SEED_DEFINITIONS).toHaveLength(10);
        expect(Object.fromEntries(SEED_DEFINITIONS.map((definition) => [definition.table, definition.rows.length])))
            .toEqual(expectedRowsByTable);
        expect(SEED_DEFINITIONS.reduce((count, definition) => count + definition.rows.length, 0)).toBe(86);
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
        expect(roleSeed.rows.map(row => row.name)).toEqual(["Administrator", "Content editor", "Member"]);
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
