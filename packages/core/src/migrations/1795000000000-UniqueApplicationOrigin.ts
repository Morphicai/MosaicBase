import { MigrationInterface, QueryRunner, TableIndex } from "typeorm";

const table = "op_sys_application_declaration";
const index = "uq_application_declaration_origin";

export class UniqueApplicationOrigin1795000000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await runner.createIndex(table, new TableIndex({ name: index, columnNames: ["origin"], isUnique: true }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropIndex(table, index);
    }
}
