import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables } from "@mosaic-base/database-config";
import { TABLES } from "./schema/1733430000000-AuthIdentifierAudit.schema";

export class AuthIdentifierAudit1733430000000 implements MigrationInterface {
    name = "AuthIdentifierAudit1733430000000";

    public async up(queryRunner: QueryRunner): Promise<void> {
        await createPortableTables(queryRunner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    public async down(): Promise<void> {
        throw new Error("Identifier ownership audit is irreversible: restore a database backup for rollback");
    }
}
