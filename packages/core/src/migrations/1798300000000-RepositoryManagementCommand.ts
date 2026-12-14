import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

const varchar = (name: string, length: number, nullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable: nullable });
const date = (name: string, nullable = false): TableColumnOptions => ({ name, type: "datetime", isNullable: nullable });
const json = (name: string, nullable = false): TableColumnOptions => ({ name, type: "text", isNullable: nullable });
const index = (name: string, columnNames: string[], isUnique = false) => ({ name, columnNames, isUnique });
const record = (): TableColumnOptions[] => [
    { ...varchar("id", 36), isPrimary: true },
    { ...date("created_at"), default: "CURRENT_TIMESTAMP(6)" },
    { ...date("updated_at"), default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
];

const TABLES: PortableTableDefinition[] = [
    {
        name: "op_repo_management_command",
        columns: [...record(), varchar("actor_id", 64), varchar("client_id", 256), varchar("command_id", 36), varchar("resource_type", 16),
            varchar("resource_id", 36), varchar("action", 16), varchar("fingerprint", 64), varchar("state", 16),
            json("result_json", true), varchar("failure_code", 64, true), date("completed_at", true)],
        indices: [index("uq_repo_management_command", ["actor_id", "client_id", "command_id"], true)],
    },
    {
        name: "op_repo_credential_ticket",
        columns: [...record(), varchar("token_hash", 64), varchar("connection_id", 36), varchar("actor_id", 64), varchar("client_id", 256),
            varchar("state", 16), json("result_json", true), date("expires_at"), date("consumed_at", true)],
        indices: [index("uq_repo_credential_token", ["token_hash"], true)],
    },
];

/** 就绪后仓库连接与托管仓库的 MCP 管理:命令幂等记录与 token 连接重新授权票据。 */
export class RepositoryManagementCommand1798300000000 implements MigrationInterface {
    name = "RepositoryManagementCommand1798300000000";
    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, TABLES);
    }
}
