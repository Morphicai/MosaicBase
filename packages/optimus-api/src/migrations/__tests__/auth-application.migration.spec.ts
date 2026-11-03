import "reflect-metadata";
import { Connection, createConnection, Table } from "typeorm";
import { AuthEntryDomain1793000000000 } from "../1793000000000-AuthEntryDomain";
import { AuthApplication1793020000000 } from "../1793020000000-AuthApplication";

describe("Application 一等公民迁移（P2/D1/D9）", () => {
    let connection: Connection;

    beforeEach(async () => {
        connection = await createConnection({
            name: `auth-application-${Date.now()}-${Math.random()}`,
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
            name: "op_auth_realm_connection",
            columns: [
                { name: "realm_connection_id", type: "integer", isPrimary: true, isGenerated: true, generationStrategy: "increment" },
                { name: "realm_id", type: "integer" },
                { name: "connection_id", type: "integer" },
                { name: "enabled", type: "boolean", default: false },
                { name: "is_default", type: "boolean", default: false },
                { name: "display_order", type: "integer", default: 0 },
            ],
        }));
        await runner.release();
    });

    afterEach(async () => { await connection?.close(); });

    async function seedLegacy() {
        const runner = connection.createQueryRunner();
        await new AuthEntryDomain1793000000000().up(runner);
        await runner.query("INSERT INTO op_auth_realm (realm_key, entry_domain) VALUES (?, ?), (?, ?)", ["shop", "client", "console", "admin"]);
        await runner.query("INSERT INTO op_auth_connection (connection_key, driver_key, entry_domain) VALUES (?, ?, ?), (?, ?, ?)", ["kc-oidc", "generic-oidc", "client", "kc-admin", "generic-oidc", "admin"]);
        await runner.release();
    }

    it("creates the application table with built-in rows, maps realm entry_domain to application_key, and keeps method app-ness in publish records", async () => {
        await seedLegacy();
        const runner = connection.createQueryRunner();
        const migration = new AuthApplication1793020000000();
        await migration.up(runner);

        const apps = await runner.query("SELECT application_key, name, session_issuer_ref, completion_policy_ref, enabled FROM op_auth_application ORDER BY application_key");
        expect(apps).toEqual([
            { application_key: "admin-app", name: "管理后台", session_issuer_ref: "admin-ticket", completion_policy_ref: "admin-prebind", enabled: 1 },
            { application_key: "client-app", name: "站点应用（C 端）", session_issuer_ref: "client-session", completion_policy_ref: "client-jit", enabled: 1 },
        ]);
        const realms = await runner.query("SELECT realm_key, application_key FROM op_auth_realm ORDER BY realm_key");
        expect(realms).toEqual([
            { realm_key: "console", application_key: "admin-app" },
            { realm_key: "shop", application_key: "client-app" },
        ]);
        // 方式不持标量归属（D9）：op_auth_connection 无 application_key 列
        expect(await runner.hasColumn("op_auth_connection", "application_key")).toBe(false);
        // 孤儿管理端方式的归属经发布记录保留：补了一条指向管理端 Realm 的停用绑定
        const publish = await runner.query("SELECT realm_id, connection_id, enabled FROM op_auth_realm_connection");
        const adminRealm = (await runner.query("SELECT realm_id FROM op_auth_realm WHERE application_key = 'admin-app'"))[0];
        const adminMethod = (await runner.query("SELECT connection_id FROM op_auth_connection WHERE connection_key = 'kc-admin'"))[0];
        expect(publish).toEqual([{ realm_id: adminRealm.realm_id, connection_id: adminMethod.connection_id, enabled: 0 }]);
        // entry_domain 已删列
        expect(await runner.hasColumn("op_auth_realm", "entry_domain")).toBe(false);
        expect(await runner.hasColumn("op_auth_connection", "entry_domain")).toBe(false);

        // 幂等重放：不产生重复行、不报错
        await migration.up(runner);
        expect((await runner.query("SELECT COUNT(*) AS count FROM op_auth_application"))[0].count).toBe(2);
        expect((await runner.query("SELECT COUNT(*) AS count FROM op_auth_realm_connection"))[0].count).toBe(1);

        // down 可逆：Realm 列还原；管理端方式的 entry_domain 从发布记录回填
        await migration.down(runner);
        expect(await runner.hasColumn("op_auth_realm", "application_key")).toBe(false);
        const revertedRealms = await runner.query("SELECT realm_key, entry_domain FROM op_auth_realm ORDER BY realm_key");
        expect(revertedRealms).toEqual([
            { realm_key: "console", entry_domain: "admin" },
            { realm_key: "shop", entry_domain: "client" },
        ]);
        const revertedConnections = await runner.query("SELECT connection_key, entry_domain FROM op_auth_connection ORDER BY connection_key");
        expect(revertedConnections).toEqual([
            { connection_key: "kc-admin", entry_domain: "admin" },
            { connection_key: "kc-oidc", entry_domain: "client" },
        ]);
        await runner.release();
    });

    it("defaults rows without entry_domain history to client-app", async () => {
        const runner = connection.createQueryRunner();
        await runner.query("INSERT INTO op_auth_realm (realm_key) VALUES (?)", ["shop"]);
        await runner.query("INSERT INTO op_auth_connection (connection_key, driver_key) VALUES (?, ?)", ["kc-oidc", "generic-oidc"]);
        const migration = new AuthApplication1793020000000();
        await migration.up(runner);
        expect((await runner.query("SELECT application_key FROM op_auth_realm"))[0].application_key).toBe("client-app");
        expect((await runner.query("SELECT COUNT(*) AS count FROM op_auth_realm_connection"))[0].count).toBe(0);
        await runner.release();
    });
});
