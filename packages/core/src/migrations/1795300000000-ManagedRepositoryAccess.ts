import { DefaultNamingStrategy, MigrationInterface, QueryRunner, Table, TableColumn, TableForeignKey, TableIndex } from "typeorm";
import type { TableColumnOptions } from "typeorm/schema-builder/options/TableColumnOptions";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

// Frozen migration schema. Do not import the current Entity classes here.
const CONNECTION = "op_repo_connection";
const REPOSITORY = "op_managed_repository";
const GRANT = "op_repo_grant";
const KEY = "op_repo_grant_key";
const RECEIPT = "op_repo_create_receipt";
const SOURCE = "op_deploy_code_source";
const DEPLOYMENT = "op_deployment";
const REPO_SOURCE_INDEX = "idx_code_source_managed_repo";
const varchar = (name: string, length: number, isNullable = false): TableColumnOptions =>
    ({ name, type: "varchar", length: String(length), isNullable });
const date = (name: string, isNullable = false): TableColumnOptions => ({ name, type: "datetime", isNullable });
const recordColumns = (): TableColumnOptions[] => [
    { ...varchar("id", 36), isPrimary: true },
    { ...date("created_at"), default: "CURRENT_TIMESTAMP(6)" },
    { ...date("updated_at"), default: "CURRENT_TIMESTAMP(6)", onUpdate: "CURRENT_TIMESTAMP(6)" },
];
const index = (name: string, columnNames: string[], isUnique = false) => ({ name, columnNames, isUnique });
const reference = (from: string, column: string, table: string) => ({
    name: new DefaultNamingStrategy().foreignKeyName(from, [column], table, ["id"]), columnNames: [column],
    referencedTableName: table, referencedColumnNames: ["id"], onDelete: "RESTRICT",
});
const TABLES: PortableTableDefinition[] = [
    {
        name: CONNECTION,
        columns: [...recordColumns(), varchar("name", 64), varchar("provider", 16), varchar("base_url", 255),
            varchar("instance_key", 64), varchar("auth_mode", 24), varchar("credential_ref", 128),
            { name: "namespaces_json", type: "text" }, { name: "operators_json", type: "text" }, varchar("identity_id", 32), varchar("identity_name", 128),
            { name: "enabled", type: "boolean", default: true }, date("last_checked_at", true), varchar("last_check_code", 40, true),
            varchar("created_by", 64)],
        indices: [index("uq_repo_connection_name", ["name"], true)],
    },
    {
        name: REPOSITORY,
        columns: [...recordColumns(), varchar("connection_id", 36), varchar("instance_key", 64), varchar("remote_id", 32),
            varchar("namespace_id", 32), varchar("namespace_path", 255), varchar("name", 128), varchar("path", 512),
            { name: "description", type: "text" }, varchar("visibility", 16), varchar("ssh_url", 1024), varchar("web_url", 1024),
            varchar("default_branch", 255, true), { name: "archived", type: "boolean", default: false },
            { name: "bound", type: "boolean", default: true }, date("last_checked_at"), varchar("created_by", 64)],
        indices: [index("uq_managed_repo_remote", ["instance_key", "remote_id"], true), index("idx_managed_repo_connection", ["connection_id", "namespace_id"])],
        foreignKeys: [reference(REPOSITORY, "connection_id", CONNECTION)],
    },
    {
        name: GRANT,
        columns: [...recordColumns(), varchar("repository_id", 36), varchar("target_id", 32), varchar("state", 24),
            { name: "current_version", type: "int" }, date("verified_at", true), varchar("last_operation_code", 40, true),
            varchar("operation_token", 36, true), date("operation_until", true), varchar("created_by", 64)],
        indices: [index("uq_repo_grant_target", ["repository_id", "target_id"], true), index("idx_repo_grant_target", ["target_id"])],
        foreignKeys: [reference(GRANT, "repository_id", REPOSITORY)],
    },
    {
        name: KEY,
        columns: [...recordColumns(), varchar("grant_id", 36), { name: "version", type: "int" }, varchar("remote_key_id", 32, true),
            varchar("title", 128), { name: "public_key", type: "text" }, varchar("fingerprint", 64), varchar("private_key_ref", 128), varchar("state", 24)],
        indices: [index("uq_repo_grant_key_version", ["grant_id", "version"], true)],
        foreignKeys: [reference(KEY, "grant_id", GRANT)],
    },
    {
        name: RECEIPT,
        columns: [...recordColumns(), varchar("connection_id", 36), varchar("created_by", 64), varchar("request_id", 64),
            varchar("params_digest", 64), varchar("namespace_id", 32), varchar("repository_name", 128),
            varchar("repository_id", 36, true), varchar("remote_id", 32, true), varchar("state", 24), varchar("failure_code", 40, true)],
        indices: [index("uq_repo_create_receipt", ["connection_id", "created_by", "request_id"], true)],
        foreignKeys: [reference(RECEIPT, "connection_id", CONNECTION)],
    },
];

export class ManagedRepositoryAccess1795300000000 implements MigrationInterface {
    name = "ManagedRepositoryAccess1795300000000";
    async up(runner: QueryRunner) {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
        const table = await runner.getTable(SOURCE);
        if (!table) throw new Error(`Expected migration table ${SOURCE}`);
        if (!table.findColumnByName("managed_repository_id"))
            await runner.addColumn(SOURCE, new TableColumn(varchar("managed_repository_id", 36, true)));
        if (!table.indices.some(item => item.name === REPO_SOURCE_INDEX))
            await runner.createIndex(SOURCE, new TableIndex(index(REPO_SOURCE_INDEX, ["managed_repository_id"])));
        const deployment = await runner.getTable(DEPLOYMENT);
        if (deployment && !deployment.findColumnByName("managed_repo_key_id"))
            await runner.addColumn(DEPLOYMENT, new TableColumn(varchar("managed_repo_key_id", 36, true)));
    }
    async down(runner: QueryRunner) {
        if ((await runner.getTable(DEPLOYMENT))?.findColumnByName("managed_repo_key_id"))
            await runner.dropColumn(DEPLOYMENT, "managed_repo_key_id");
        const table = await runner.getTable(SOURCE);
        if (table?.findColumnByName("managed_repository_id")) {
            if (table.indices.some(item => item.name === REPO_SOURCE_INDEX)) await runner.dropIndex(SOURCE, REPO_SOURCE_INDEX);
            await runner.dropColumn(SOURCE, "managed_repository_id");
        }
        await dropPortableTables(runner, TABLES);
    }
}
