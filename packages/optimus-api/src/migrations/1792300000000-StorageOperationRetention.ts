import { MigrationInterface, QueryRunner, TableColumn, TableIndex } from "typeorm";
import { addPortableColumn } from "./schema/portable-data";

export class StorageOperationRetention1792300000000 implements MigrationInterface {
    name = "StorageOperationRetention1792300000000";
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_storage_operation", new TableColumn({ name: "completed_at", type: "bigint", isNullable: true }));
        const table = await runner.getTable("op_storage_operation");
        if (!table.indices.some(index => index.name === "idx_storage_operation_retention")) await runner.createIndex(table.name, new TableIndex({ name: "idx_storage_operation_retention", columnNames: ["storageId", "kind", "status", "completed_at"] }));
    }
    async down(): Promise<void> { throw new Error("Upload idempotency retention requires an explicit forward migration"); }
}
