import { MigrationInterface, QueryRunner, Table, TableIndex } from "typeorm";

export class DatabaseAuthState1792100000000 implements MigrationInterface {
    name = "DatabaseAuthState1792100000000";
    async up(runner: QueryRunner): Promise<void> {
        if (await runner.hasTable("op_auth_state")) return;
        await runner.createTable(new Table({
            name: "op_auth_state",
            columns: [
                { name: "id", type: "varchar", length: "64", isPrimary: true },
                { name: "payload", type: "text" },
                { name: "revision", type: "varchar", length: "36" },
                { name: "expires_at", type: "bigint" },
            ],
            indices: [new TableIndex({ name: "idx_auth_state_expires_at", columnNames: ["expires_at"] })],
        }));
    }
    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_auth_state", true);
    }
}
