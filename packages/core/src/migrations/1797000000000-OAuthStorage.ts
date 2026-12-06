import { MigrationInterface, QueryRunner, Table, TableIndex } from "typeorm";

/** OAuth 协议模型与应用 grant 安全状态。旧开发 token/client 不做运行时兼容。 */
export class OAuthStorage1797000000000 implements MigrationInterface {
    name = "OAuthStorage1797000000000";

    async up(runner: QueryRunner): Promise<void> {
        const database = runner.connection.options.type;
        const sqlite = database === "sqlite" || database === "better-sqlite3";
        const id = sqlite
            ? { name: "id", type: "integer", isPrimary: true }
            : { name: "id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" as const };

        await runner.createTable(new Table({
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
        }));
        for (const [name, column] of [["uid", "uid"], ["user_code", "user_code"], ["grant_id", "grant_id"], ["expires_at", "expires_at"]] as const) {
            await runner.createIndex("op_oauth_model", new TableIndex({ name: `idx_oauth_model_${name}`, columnNames: [column] }));
        }

        await runner.createTable(new Table({
            name: "op_oauth_grant",
            columns: [
                id,
                { name: "grant_id", type: "varchar", length: "256", isUnique: true },
                { name: "client_id", type: "varchar", length: "256" },
                { name: "user_id", type: "varchar", length: "128" },
                { name: "credential_version", type: "int" },
                { name: "scopes", type: "text" },
                { name: "source_epoch", type: "text", isNullable: true },
                { name: "revoked", type: "boolean", default: false },
                { name: "expires_at", type: "bigint", isNullable: true },
                { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
            ],
        }));
        await runner.createIndex("op_oauth_grant", new TableIndex({ name: "idx_oauth_grant_grant_id", columnNames: ["grant_id"] }));
        await runner.createIndex("op_oauth_grant", new TableIndex({ name: "idx_oauth_grant_user_id", columnNames: ["user_id"] }));
        await runner.createIndex("op_oauth_grant", new TableIndex({ name: "idx_oauth_grant_client_id", columnNames: ["client_id"] }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_oauth_grant");
        await runner.dropTable("op_oauth_model");
    }
}
