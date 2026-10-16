import { MigrationInterface, QueryRunner, Table, TableIndex, TableForeignKey } from "typeorm";
import { createPortableTables } from "@mosaic-base/database-config";
const BUILTIN_KEYS = ["copyright", "site_title", "site_description", "site_keywords", "og_image", "favicon_url", "site_name", "site_logo", "contact_email", "contact_phone", "terms_of_service", "privacy_policy", "footer_links", "social_media", "site_settings"];
export class PublicSiteConfiguration1791160000000 implements MigrationInterface {
    name = "PublicSiteConfiguration1791160000000";
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, [{ name: "op_sys_site", columns: [
            { name: "key", type: "varchar", length: "20", isPrimary: true },
            { name: "config", type: "text" }, { name: "updated_by", type: "varchar", length: "36" },
            { name: "updated_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
        ] }], { Table, TableIndex, TableForeignKey });
        const rows = await runner.manager.createQueryBuilder().select("id").from("op_sys_document", "document")
            .where("is_built_in = :builtin", { builtin: true }).andWhere("doc_key IN (:...keys)", { keys: BUILTIN_KEYS }).getRawMany();
        const ids = rows.map(row => row.id);
        if (ids.length) {
            await runner.manager.createQueryBuilder().delete().from("op_sys_document_perm").where("document_id IN (:...ids)", { ids }).execute();
            await runner.manager.createQueryBuilder().delete().from("op_sys_document").where("id IN (:...ids)", { ids }).execute();
        }
    }
    async down(): Promise<void> { throw new Error("Old built-in site templates were reset; restore a reviewed backup"); }
}
