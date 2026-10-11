import { BOOTSTRAP_DATA_REVISION, SEED_DEFINITIONS, roleSeed, serviceRegistrySeed, articleSeed, articleVersionSeed } from "./seed-definitions";
import { AUTH_BOOTSTRAP_DEFINITION } from "./auth-bootstrap-definition";
import { defaultSiteConfig } from "@optimus/site-contract";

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
        op_sys_service_registry: 5,
    };

    it("documents the current 10-table, 87-row template", () => {
        expect(BOOTSTRAP_DATA_REVISION).toBe("2026-10-11.2");
        expect(SEED_DEFINITIONS).toHaveLength(10);
        expect(Object.fromEntries(SEED_DEFINITIONS.map((definition) => [definition.table, definition.rows.length])))
            .toEqual(expectedRowsByTable);
        expect(SEED_DEFINITIONS.reduce((count, definition) => count + definition.rows.length, 0)).toBe(87);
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
