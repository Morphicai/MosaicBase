import { MigrationInterface, QueryRunner, Table, TableColumn } from "typeorm";
import { addPortableColumn } from "./schema/portable-data";

export class ContentWriteSafety1792400000000 implements MigrationInterface {
    name = "ContentWriteSafety1792400000000";
    async up(runner: QueryRunner): Promise<void> {
        await addPortableColumn(runner, "op_sys_article", new TableColumn({ name: "edit_revision", type: "int", default: 1 }));
        if (!await runner.hasTable("op_content_write_receipt")) await runner.createTable(new Table({
            name: "op_content_write_receipt",
            columns: [
                { name: "receiptId", type: "varchar", length: "36", isPrimary: true },
                { name: "actorId", type: "varchar", length: "64" },
                { name: "commandId", type: "varchar", length: "36" },
                { name: "fingerprint", type: "varchar", length: "64" },
                { name: "result", type: "text" },
                { name: "expiresAt", type: "bigint" },
            ],
            indices: [
                { name: "uk_content_command_actor", columnNames: ["actorId", "commandId"], isUnique: true },
                { name: "idx_content_command_expiry", columnNames: ["expiresAt"] },
            ],
        }));
    }
    async down(): Promise<void> { throw new Error("Content safety requires an explicit forward migration"); }
}
