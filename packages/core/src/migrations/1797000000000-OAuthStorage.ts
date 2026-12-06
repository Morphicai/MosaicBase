import { MigrationInterface, QueryRunner, Table, TableIndex } from "typeorm";

/**
 * OAuth 存储表迁移（授权码、refresh token、grant）。
 *
 * 表：
 *   op_oauth_authorization_code — 授权码（一次性使用，PKCE）
 *   op_oauth_refresh_token      — refresh token（轮换 + 撤销）
 *   op_oauth_grant              — grant（credentialVersion + 来源纪元快照）
 */
export class OAuthStorage1797000000000 implements MigrationInterface {
    name = "OAuthStorage1797000000000";

    async up(runner: QueryRunner): Promise<void> {
        const database = runner.connection.options.type;
        const sqlite = database === "sqlite" || database === "better-sqlite3";
        // SQLite 的 INTEGER PRIMARY KEY 自动使用 rowid；PG/MySQL 需要显式自增。
        const id = sqlite
            ? { name: "id", type: "integer", isPrimary: true }
            : { name: "id", type: "bigint", isPrimary: true, isGenerated: true, generationStrategy: "increment" as const };
        // 授权码表
        await runner.createTable(new Table({
            name: "op_oauth_authorization_code",
            columns: [
                id,
                { name: "code", type: "varchar", length: "128", isUnique: true },
                { name: "client_id", type: "varchar", length: "128" },
                { name: "redirect_uri", type: "varchar", length: "512" },
                { name: "user_id", type: "varchar", length: "128" },
                { name: "credential_version", type: "int" },
                { name: "scopes", type: "text" },
                { name: "code_challenge", type: "varchar", length: "128" },
                { name: "code_challenge_method", type: "varchar", length: "8" },
                { name: "expires_at", type: "bigint" },
                { name: "used", type: "boolean", default: false },
                { name: "grant_id", type: "varchar", length: "128", isNullable: true },
                { name: "source_epoch", type: "text", isNullable: true },
                { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
            ],
        }));

        // refresh token 表
        await runner.createTable(new Table({
            name: "op_oauth_refresh_token",
            columns: [
                id,
                { name: "token", type: "varchar", length: "128", isUnique: true },
                { name: "client_id", type: "varchar", length: "128" },
                { name: "user_id", type: "varchar", length: "128" },
                { name: "credential_version", type: "int" },
                { name: "scopes", type: "text" },
                { name: "grant_id", type: "varchar", length: "128" },
                { name: "source_epoch", type: "text", isNullable: true },
                { name: "expires_at", type: "bigint" },
                { name: "revoked", type: "boolean", default: false },
                { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
            ],
        }));

        await runner.createIndex("op_oauth_refresh_token", new TableIndex({
            name: "idx_oauth_refresh_token",
            columnNames: ["token"],
        }));

        await runner.createIndex("op_oauth_refresh_token", new TableIndex({
            name: "idx_oauth_grant_id",
            columnNames: ["grant_id"],
        }));

        // grant 表
        await runner.createTable(new Table({
            name: "op_oauth_grant",
            columns: [
                id,
                { name: "grant_id", type: "varchar", length: "128", isUnique: true },
                { name: "client_id", type: "varchar", length: "128" },
                { name: "user_id", type: "varchar", length: "128" },
                { name: "credential_version", type: "int" },
                { name: "scopes", type: "text" },
                { name: "source_epoch", type: "text", isNullable: true },
                { name: "revoked", type: "boolean", default: false },
                { name: "expires_at", type: "bigint", isNullable: true },
                { name: "created_at", type: "datetime", default: "CURRENT_TIMESTAMP" },
            ],
        }));

        await runner.createIndex("op_oauth_grant", new TableIndex({
            name: "idx_oauth_grant",
            columnNames: ["grant_id"],
        }));
    }

    async down(runner: QueryRunner): Promise<void> {
        await runner.dropTable("op_oauth_grant");
        await runner.dropTable("op_oauth_refresh_token");
        await runner.dropTable("op_oauth_authorization_code");
    }
}
