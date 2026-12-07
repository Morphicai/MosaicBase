import { MigrationInterface, QueryRunner, Table, TableForeignKey, TableIndex } from "typeorm";
import { createPortableTables, dropPortableTables, PortableTableDefinition } from "@mosaic-base/database-config";

/** OAuth 协议模型与应用 grant 安全状态。旧开发 token/client 不做运行时兼容。 */
const TABLES: PortableTableDefinition[] = [
    {
        name: "op_oauth_model",
        columns: [
            { name: "kind", type: "varchar", length: "64", isPrimary: true },
            { name: "id", type: "varchar", length: "256", isPrimary: true },
            { name: "uid", type: "varchar", length: "256", isNullable: true },
            { name: "user_code", type: "varchar", length: "256", isNullable: true },
            { name: "grant_id", type: "varchar", length: "256", isNullable: true },
            { name: "payload", type: "text" },
            { name: "expires_at", type: "bigint", isNullable: true },
            { name: "consumed_at", type: "datetime", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
        ],
        indices: ["uid", "user_code", "grant_id", "expires_at"].map(column => ({
            name: `idx_oauth_model_${column}`, columnNames: [column],
        })),
    },
    {
        name: "op_oauth_quota",
        columns: [
            { name: "id", type: "varchar", length: "64", isPrimary: true },
            { name: "client_count", type: "int", default: 0 },
        ],
    },
    {
        name: "op_oauth_grant",
        columns: [
            { name: "id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
            { name: "grant_id", type: "varchar", length: "256" },
            { name: "client_id", type: "varchar", length: "256" },
            { name: "user_id", type: "varchar", length: "128" },
            { name: "credential_version", type: "int" },
            { name: "scopes", type: "text" },
            { name: "source_epoch", type: "text", isNullable: true },
            { name: "revoked", type: "boolean", default: false },
            { name: "expires_at", type: "bigint", isNullable: true },
            { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
        ],
        indices: [
            { name: "idx_oauth_grant_grant_id", columnNames: ["grant_id"], isUnique: true },
            { name: "idx_oauth_grant_user_id", columnNames: ["user_id"] },
            { name: "idx_oauth_grant_client_id", columnNames: ["client_id"] },
        ],
    },
];

export class OAuthStorage1797000000000 implements MigrationInterface {
    name = "OAuthStorage1797000000000";

    async up(runner: QueryRunner): Promise<void> {
        await createPortableTables(runner, TABLES, { Table, TableIndex, TableForeignKey });
    }

    async down(runner: QueryRunner): Promise<void> {
        await dropPortableTables(runner, TABLES);
    }
}
