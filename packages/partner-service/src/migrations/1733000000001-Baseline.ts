import { MigrationInterface, QueryRunner, Table, TableIndex, TableForeignKey } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { BASELINE_SCHEMA } from "./schema/baseline.schema";

/** Frozen baseline shared by SQLite, MySQL and PostgreSQL through TypeORM QueryRunner. */
export class Baseline1733000000001 implements MigrationInterface {
    name = "Baseline1733000000001";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, BASELINE_SCHEMA, { Table, TableIndex, TableForeignKey });
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await dropPortableTables(queryRunner, BASELINE_SCHEMA);
    }
}
