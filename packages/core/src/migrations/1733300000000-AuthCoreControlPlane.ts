import { MigrationInterface, QueryRunner, Table, TableIndex, TableForeignKey } from "typeorm";
import { createPortableTables, dropPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1733300000000-AuthCoreControlPlane.schema";

/** Frozen Auth schema migration shared by SQLite, MySQL and PostgreSQL. */
export class AuthCoreControlPlane1733300000000 implements MigrationInterface {
    name = "AuthCoreControlPlane1733300000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await dropPortableTables(queryRunner, TABLES);
    }
}
