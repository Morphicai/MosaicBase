import { DefaultNamingStrategy, MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const varchar = (name: string, length: number, isNullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable });
const date = (name: string, isNullable = false): TableColumnOptions => ({ name, type: "datetime", isNullable });
const table = "op_repo_github_app";
const TABLES: PortableTableDefinition[] = [{
    name: table,
    columns: [
        { ...varchar("id", 36), isPrimary: true },
        { ...date("created_at"), default: "CURRENT_TIMESTAMP(6)" },
        { ...date("updated_at"), default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
        varchar("name", 64), varchar("organization", 255), varchar("public_api_url", 1024), varchar("admin_origin", 512),
        { name: "operators_json", type: "text" },
        { name: "webhook_enabled", type: "boolean" }, varchar("webhook_url", 1024),
        varchar("create_state_hash", 64), varchar("setup_state_hash", 64), varchar("state", 24),
        varchar("app_id", 32, true), varchar("app_slug", 128, true), varchar("client_id", 128, true),
        varchar("private_key_ref", 128, true), varchar("webhook_secret_ref", 128, true), varchar("client_secret_ref", 128, true),
        varchar("installation_id", 32, true), varchar("connection_id", 36, true), varchar("last_error", 64, true),
        date("expires_at"), date("converted_at", true), date("installed_at", true), varchar("created_by", 64),
    ],
    indices: [
        { name: "uq_repo_github_create_state", columnNames: ["create_state_hash"], isUnique: true },
        { name: "uq_repo_github_setup_state", columnNames: ["setup_state_hash"], isUnique: true },
        { name: "uq_repo_github_installation", columnNames: ["installation_id"], isUnique: true },
        { name: "uq_repo_github_connection", columnNames: ["connection_id"], isUnique: true },
    ],
    foreignKeys: [{
        name: new DefaultNamingStrategy().foreignKeyName(table, ["connection_id"], "op_repo_connection", ["id"]),
        columnNames: ["connection_id"], referencedTableName: "op_repo_connection", referencedColumnNames: ["id"], onDelete: "RESTRICT",
    }],
}];

export class GitHubAppRepositoryIntegration1797100000000 implements MigrationInterface {
    name = "GitHubAppRepositoryIntegration1797100000000";
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
    }
    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, TABLES);
    }
}
