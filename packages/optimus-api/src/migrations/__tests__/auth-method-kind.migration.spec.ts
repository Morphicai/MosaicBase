import "reflect-metadata";
import { Connection, createConnection, Table } from "typeorm";
import { AuthMethodKind1733390000000 } from "../1733390000000-AuthMethodKind";

describe("AuthMethodKind migration", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `auth-method-kind-${Date.now()}-${Math.random()}`,
            type: "better-sqlite3",
            database: ":memory:",
            entities: [],
            synchronize: false,
        });
        await connection.createQueryRunner().createTable(new Table({
            name: "op_auth_connection",
            columns: [
                { name: "connection_id", type: "integer", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "connection_key", type: "varchar", length: "64" },
                { name: "driver_key", type: "varchar", length: "64" },
            ],
        }));
        await connection.query("INSERT INTO op_auth_connection (connection_key, driver_key) VALUES (?, ?)", ["old-oidc", "generic-oidc"]);
    });

    afterEach(async () => { await connection?.close(); });

    it("adds the same TypeORM column without assigning a provider to historical OIDC rows", async () => {
        const runner = connection.createQueryRunner();
        const migration = new AuthMethodKind1733390000000();
        await migration.up(runner);
        await migration.up(runner);
        const rows = await runner.query("SELECT method_kind FROM op_auth_connection WHERE connection_key = ?", ["old-oidc"]);
        expect(rows).toEqual([{ method_kind: null }]);
        const table = await runner.getTable("op_auth_connection");
        expect(table?.findColumnByName("method_kind")?.isNullable).toBe(true);
        expect(table?.indices.filter((index) => index.columnNames.includes("method_kind"))).toHaveLength(1);
        await runner.query("UPDATE op_auth_connection SET method_kind = ? WHERE connection_key = ?", ["google", "old-oidc"]);
        await expect(migration.down(runner)).rejects.toThrow("configured login methods");
        await runner.query("UPDATE op_auth_connection SET method_kind = NULL WHERE connection_key = ?", ["old-oidc"]);
        await migration.down(runner);
        expect(await runner.hasColumn("op_auth_connection", "method_kind")).toBe(false);
        await runner.release();
    });
});
