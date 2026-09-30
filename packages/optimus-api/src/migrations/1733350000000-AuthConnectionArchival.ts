import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { addPortableColumn, dropPortableColumn, selectAll, updateBy } from "./schema/portable-data";

/** Reversible Connection archival and explicit test-resource classification. */
export class AuthConnectionArchival1733350000000 implements MigrationInterface {
    name = "AuthConnectionArchival1733350000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        const table = "op_auth_connection";
        const enumType = queryRunner.connection.options.type === "mysql" ? "enum" : "varchar";
        await addPortableColumn(queryRunner, table, new TableColumn({ name: "resource_kind", type: enumType, ...(enumType === "enum" ? { enum: ["standard", "test"] } : { length: "16" }), isNullable: false, default: "'standard'" }));
        await addPortableColumn(queryRunner, table, new TableColumn({ name: "archived_at", type: queryRunner.connection.options.type === "postgres" ? "timestamp" : "datetime", isNullable: true }));
        await addPortableColumn(queryRunner, table, new TableColumn({ name: "archived_by", type: "varchar", length: "64", isNullable: true }));
        const schema = await queryRunner.getTable(table);
        if (!schema?.indices.some((index) => index.name === "IDX_auth_connection_resource_kind")) await queryRunner.createIndex(table, new TableIndex({ name: "IDX_auth_connection_resource_kind", columnNames: ["resource_kind"] }));
        if (!schema?.indices.some((index) => index.name === "IDX_auth_connection_archived_at")) await queryRunner.createIndex(table, new TableIndex({ name: "IDX_auth_connection_archived_at", columnNames: ["archived_at"] }));
        // Historical test fixtures used a stable e2e naming convention. New
        // fixtures set resource_kind explicitly; this only cleans legacy rows.
        for (const row of await selectAll(queryRunner, table)) {
            if (typeof row.connection_key === "string" && row.connection_key.includes("e2e")) {
                await updateBy(queryRunner, table, "connection_key", row.connection_key, { resource_kind: "test" });
            }
        }
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        const table = "op_auth_connection";
        const schema = await queryRunner.getTable(table);
        for (const name of ["IDX_auth_connection_archived_at", "IDX_auth_connection_resource_kind"]) {
            if (schema?.indices.some((index) => index.name === name)) await queryRunner.dropIndex(table, name);
        }
        for (const name of ["archived_by", "archived_at", "resource_kind"]) {
            await dropPortableColumn(queryRunner, table, name);
        }
    }
}
