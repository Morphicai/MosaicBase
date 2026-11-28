import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1793100000000-AdminInvitation.schema";

export class AdminInvitation1793100000000 implements MigrationInterface {
    name = "AdminInvitation1793100000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await dropPortableTables(queryRunner, TABLES);
    }
}
