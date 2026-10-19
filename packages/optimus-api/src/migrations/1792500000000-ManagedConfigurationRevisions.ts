import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";
import { addPortableColumn, insertIgnore } from "./schema/portable-data";

export class ManagedConfigurationRevisions1792500000000 implements MigrationInterface {
    name = "ManagedConfigurationRevisions1792500000000";
    async up(runner: QueryRunner): Promise<void> {
        for (const name of ["op_sys_i18n_entry", "op_sys_site", "op_sys_federation_module", "op_sys_federation_application"]) {
            await addPortableColumn(runner, name, new TableColumn({ name: "row_revision", type: "int", default: 1 }));
        }
        // JS dictionaries and SQLite distinguish Title/title. MySQL's default
        // case-insensitive collation must not make a previewed create fail at INSERT.
        if (runner.connection.options.type === "mysql") {
            const key = (await runner.getTable("op_sys_i18n_entry")).findColumnByName("key");
            if (key.collation !== "utf8mb4_bin") await runner.query("ALTER TABLE op_sys_i18n_entry MODIFY COLUMN `key` varchar(128) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL");
        }
        if (!await runner.hasTable("op_i18n_namespace_state")) await runner.createTable(new Table({ name: "op_i18n_namespace_state", columns: [
            { name: "namespace", type: "varchar", length: "64", isPrimary: true },
            { name: "content_revision", type: "int", default: 0 },
        ] }));
        // Initialize revision metadata for current-model data; never rewrite names or values.
        const rows = await runner.query("SELECT DISTINCT namespace FROM op_sys_i18n_entry");
        for (const row of rows) await insertIgnore(runner, "op_i18n_namespace_state", { namespace: row.namespace, content_revision: 1 });
    }
    async down(): Promise<void> { throw new Error("Configuration revisions require an explicit forward migration"); }
}
