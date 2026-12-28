import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const tables: PortableTableDefinition[] = [{
    name: "op_sys_portal_domain_revision",
    columns: [
        { name: "host", type: "varchar", length: "260", isPrimary: true },
        { name: "version", type: "int", isPrimary: true },
        { name: "configuration", type: "text" },
        { name: "actor", type: "varchar", length: "100" },
        { name: "action", type: "varchar", length: "24" },
        { name: "recorded_at", type: "varchar", length: "24" },
    ],
}, {
    name: "op_sys_portal_domain_request",
    columns: [
        { name: "id", type: "varchar", length: "36", isPrimary: true },
        { name: "origin", type: "varchar", length: "260" },
        { name: "base_version", type: "int" },
        { name: "mapping", type: "text" },
        { name: "requester_id", type: "int" },
        { name: "requester", type: "varchar", length: "50" },
        { name: "contract", type: "varchar", length: "64" },
        { name: "recorded_at", type: "varchar", length: "24" },
        { name: "published_version", type: "int", isNullable: true },
    ],
}];

export class PortalDomainMappings1798700000000 implements MigrationInterface {
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, tables, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, tables);
    }
}
