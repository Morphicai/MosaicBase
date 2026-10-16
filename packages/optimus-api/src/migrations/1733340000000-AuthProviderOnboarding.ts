import { MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1733340000000-AuthProviderOnboarding.schema";
import { addPortableColumn, dropPortableColumn } from "./schema/portable-data";

/** Versioned Provider onboarding schema and Connection metadata. */
export class AuthProviderOnboarding1733340000000 implements MigrationInterface {
    name = "AuthProviderOnboarding1733340000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await addPortableColumn(queryRunner, "op_auth_connection", new TableColumn({ name: "integration_id", type: "bigint", isNullable: true }));
        await addPortableColumn(queryRunner, "op_auth_connection", new TableColumn({ name: "config_fingerprint", type: "varchar", length: "128", isNullable: true }));
        const table = await queryRunner.getTable("op_auth_connection");
        if (!table?.indices.some((item) => item.name === "IDX_auth_connection_integration_id")) {
            await queryRunner.createIndex("op_auth_connection", new TableIndex({ name: "IDX_auth_connection_integration_id", columnNames: ["integration_id"] }));
        }
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await dropPortableTables(queryRunner, TABLES);
        const table = await queryRunner.getTable("op_auth_connection");
        if (table?.indices.some((item) => item.name === "IDX_auth_connection_integration_id")) {
            await queryRunner.dropIndex("op_auth_connection", "IDX_auth_connection_integration_id");
        }
        await dropPortableColumn(queryRunner, "op_auth_connection", "config_fingerprint");
        await dropPortableColumn(queryRunner, "op_auth_connection", "integration_id");
    }
}
