import { MigrationInterface, QueryRunner, Table } from "typeorm";
import { insertIgnore } from "./schema/portable-data";

export class FederationRevisionIdentity1792600000000 implements MigrationInterface {
    name = "FederationRevisionIdentity1792600000000";
    async up(runner: QueryRunner): Promise<void> {
        if (!await runner.hasTable("op_sys_federation_revision")) await runner.createTable(new Table({ name: "op_sys_federation_revision", columns: [
            { name: "kind", type: "varchar", length: "12", isPrimary: true },
            { name: "key", type: "varchar", length: "50", isPrimary: true },
            { name: "last_revision", type: "int" },
        ] }));
        for (const [kind, table, identifier] of [["module", "op_sys_federation_module", "key"], ["application", "op_sys_federation_application", "appId"]]) {
            const rows = await runner.query(`SELECT * FROM ${table}`);
            for (const row of rows) await insertIgnore(runner, "op_sys_federation_revision", { kind, key: row[identifier], last_revision: row.row_revision });
        }
    }
    async down(): Promise<void> { throw new Error("Federation control identities require an explicit forward migration"); }
}
