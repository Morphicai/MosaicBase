import "reflect-metadata";
import { Connection, createConnection, Table } from "typeorm";
import { AuthEntryDomain1793000000000 } from "../1793000000000-AuthEntryDomain";
import { AdminAuthIdentity1793010000000 } from "../1793010000000-AdminAuthIdentity";

describe("Admin SSO migrations", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `admin-auth-identity-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [],
            synchronize: false,
        });
        const runner = connection.createQueryRunner();
        await runner.createTable(new Table({
            name: "op_auth_realm",
            columns: [
                { name: "realm_id", type: "integer", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "realm_key", type: "varchar", length: "64" },
            ],
        }));
        await runner.createTable(new Table({
            name: "op_auth_connection",
            columns: [
                { name: "connection_id", type: "integer", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "connection_key", type: "varchar", length: "64" },
                { name: "driver_key", type: "varchar", length: "64" },
            ],
        }));
        await runner.createTable(new Table({
            name: "op_sys_user",
            columns: [
                { name: "id", type: "integer", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "account", type: "varchar", length: "32" },
            ],
        }));
        await runner.query("INSERT INTO op_auth_realm (realm_key) VALUES (?)", ["legacy-client-realm"]);
        await runner.query("INSERT INTO op_auth_connection (connection_key, driver_key) VALUES (?, ?)", ["legacy-oidc", "generic-oidc"]);
        await runner.release();
    });

    afterEach(async () => { await connection?.close(); });

    it("adds entry_domain with client default to realm and connection, reversible", async () => {
        const runner = connection.createQueryRunner();
        const migration = new AuthEntryDomain1793000000000();
        await migration.up(runner);
        await migration.up(runner);
        for (const table of ["op_auth_realm", "op_auth_connection"]) {
            expect(await runner.hasColumn(table, "entry_domain")).toBe(true);
            const rows = await runner.query(`SELECT entry_domain FROM ${table}`);
            expect(rows.every((row) => row.entry_domain === "client")).toBe(true);
        }
        await migration.down(runner);
        for (const table of ["op_auth_realm", "op_auth_connection"]) {
            expect(await runner.hasColumn(table, "entry_domain")).toBe(false);
        }
        await migration.up(runner);
        expect(await runner.hasColumn("op_auth_realm", "entry_domain")).toBe(true);
        await runner.release();
    });

    it("creates op_admin_auth_identity with a unique identity link, reversible", async () => {
        const runner = connection.createQueryRunner();
        await new AuthEntryDomain1793000000000().up(runner);
        const migration = new AdminAuthIdentity1793010000000();
        await migration.up(runner);
        await runner.query("INSERT INTO op_sys_user (account) VALUES (?)", ["sso-admin"]);
        await runner.query("INSERT INTO op_auth_connection (connection_key, driver_key, entry_domain) VALUES (?, ?, ?)", ["feishu-admin", "feishu-web", "admin"]);
        await runner.query(
            "INSERT INTO op_admin_auth_identity (user_id, connection_id, issuer, subject, status) VALUES (?, ?, ?, ?, ?)",
            [1, 1, "https://feishu.example", "ou_admin_1", "pending"],
        );
        await expect(runner.query(
            "INSERT INTO op_admin_auth_identity (user_id, connection_id, issuer, subject, status) VALUES (?, ?, ?, ?, ?)",
            [1, 1, "https://feishu.example", "ou_admin_1", "pending"],
        )).rejects.toThrow();
        const table = await runner.getTable("op_admin_auth_identity");
        expect(table?.findColumnByName("entry_domain")).toBeUndefined();
        await migration.down(runner);
        expect(await runner.hasTable("op_admin_auth_identity")).toBe(false);
        await runner.release();
    });
});
