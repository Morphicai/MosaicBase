import { MigrationInterface, QueryRunner, TableColumn, TableForeignKey } from "typeorm";
import { addPortableColumn } from "./schema/portable-data";

/** One TypeORM structural definition for SQLite/MySQL; no test-data or Session backfill. */
export class AuthProviderInstances1733440000000 implements MigrationInterface {
    name = "AuthProviderInstances1733440000000";
    async up(runner: QueryRunner): Promise<void> {
        for (const table of ["op_auth_provider_integration", "op_auth_connection", "op_auth_realm_connection"]) {
            await addPortableColumn(runner, table, new TableColumn({ name: "session_version", type: "int", default: "1" }));
        }
        await addPortableColumn(runner, "op_auth_provider_integration", new TableColumn({ name: "enabled", type: "boolean", default: "TRUE" }));
        for (const [table, name, type, length] of [
            ["op_auth_provider_integration", "public_config", "text", undefined],
            ["op_auth_provider_integration", "credential_ref", "varchar", "191"],
            ["op_auth_connection", "upstream_method_key", "varchar", "191"],
            ["op_auth_connection", "readiness_snapshot", "text", undefined],
            ["op_auth_connection", "session_policy", "text", undefined],
        ]) await addPortableColumn(runner, table, new TableColumn({ name, type, length, isNullable: true }));
        await addPortableColumn(runner, "op_auth_provider_integration", new TableColumn({ name: "credential_version", type: "int", default: "1" }));
        const orphans = await runner.query("SELECT c.integration_id FROM op_auth_connection c LEFT JOIN op_auth_provider_integration i ON i.integration_id = c.integration_id WHERE c.integration_id IS NOT NULL AND i.integration_id IS NULL LIMIT 1");
        if (orphans.length) throw new Error("Auth Integration orphan references must be reviewed before migration; no automatic reassignment");
        const table = await runner.getTable("op_auth_connection");
        if (!table.foreignKeys.some(key => key.columnNames.includes("integration_id"))) {
            if (["sqlite", "better-sqlite3"].includes(runner.connection.options.type)) {
                // Defer existing RESTRICT checks while TypeORM rebuilds the parent table.
                // Child tables are preserved; this is transport portability, not a second schema.
                await runner.query("PRAGMA defer_foreign_keys = ON");
            }
            await runner.createForeignKey("op_auth_connection", new TableForeignKey({ name: "FK_auth_connection_integration",
                columnNames: ["integration_id"], referencedTableName: "op_auth_provider_integration",
                referencedColumnNames: ["integration_id"], onDelete: "RESTRICT" }));
            if (["sqlite", "better-sqlite3"].includes(runner.connection.options.type)) {
                const errors = await runner.query("PRAGMA foreign_key_check");
                if (errors.length) throw new Error("Auth Integration migration has inconsistent foreign references");
                // SQLite's deferred DROP-table counter survives the replacement table.
                // Check the complete final graph before clearing this stale counter.
                await runner.query("PRAGMA defer_foreign_keys = OFF");
            }
        }
    }
    async down(): Promise<void> { throw new Error("Auth instance/session versions are intentionally irreversible; restore a reviewed backup"); }
}
