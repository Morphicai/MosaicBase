import { BOOTSTRAP_DATA_REVISION, SEED_DEFINITIONS } from "./seed-definitions";

describe("clean-install seed inventory", () => {
    const expectedRowsByTable: Record<string, number> = {
        op_sys_role: 3,
        op_sys_document: 15,
        op_sys_document_perm: 27,
        op_sys_role_menu: 72,
        op_sys_category: 3,
        op_sys_article: 1,
        op_sys_article_version: 1,
        op_sys_dictionary_collection: 0,
        op_sys_dictionary: 0,
        op_sys_service_registry: 6,
    };

    it("documents the current 10-table, 128-row template", () => {
        expect(BOOTSTRAP_DATA_REVISION).toBe("2026-09-24.1");
        expect(SEED_DEFINITIONS).toHaveLength(10);
        expect(Object.fromEntries(SEED_DEFINITIONS.map((definition) => [definition.table, definition.rows.length])))
            .toEqual(expectedRowsByTable);
        expect(SEED_DEFINITIONS.reduce((count, definition) => count + definition.rows.length, 0)).toBe(128);
    });
});
