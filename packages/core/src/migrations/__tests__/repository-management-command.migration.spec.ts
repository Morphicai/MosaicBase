import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { createConnection } from "typeorm";
import { RepositoryManagementCommand1798300000000 } from "../1798300000000-RepositoryManagementCommand";

it("creates the repository management command and credential ticket tables and removes them on rollback", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false });
    const runner = db.createQueryRunner();
    const command = [randomUUID(), "1", "fixture", randomUUID(), "connection", randomUUID(), "disable", "a".repeat(64), "completed"];
    const insert = (id: string) => runner.query("INSERT INTO op_repo_management_command " +
        "(id, actor_id, client_id, command_id, resource_type, resource_id, action, fingerprint, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [id, ...command.slice(1)]);
    try {
        const migration = new RepositoryManagementCommand1798300000000();
        await migration.up(runner);
        for (const table of ["op_repo_management_command", "op_repo_credential_ticket"]) expect(await runner.hasTable(table)).toBe(true);
        await insert(command[0]);
        await expect(insert(randomUUID())).rejects.toThrow(/UNIQUE/);
        expect(await runner.query("SELECT state, result_json, completed_at FROM op_repo_management_command")).toEqual([{ state: "completed", result_json: null, completed_at: null }]);
        await runner.query("INSERT INTO op_repo_credential_ticket (id, token_hash, connection_id, actor_id, client_id, state, expires_at) VALUES (?, ?, ?, ?, ?, 'active', '2027-01-01 00:00:00')",
            [randomUUID(), "b".repeat(64), command[5], "1", "fixture"]);
        await expect(runner.query("INSERT INTO op_repo_credential_ticket (id, token_hash, connection_id, actor_id, client_id, state, expires_at) VALUES (?, ?, ?, ?, ?, 'active', '2027-01-01 00:00:00')",
            [randomUUID(), "b".repeat(64), command[5], "1", "fixture"])).rejects.toThrow(/UNIQUE/);
        expect(await runner.query("SELECT state FROM op_repo_credential_ticket")).toEqual([{ state: "active" }]);
        await migration.down(runner);
        for (const table of ["op_repo_management_command", "op_repo_credential_ticket"]) expect(await runner.hasTable(table)).toBe(false);
    } finally {
        await runner.release();
        await db.close();
    }
});

it("upgrades and rolls back on a complete pre-existing schema without changing existing users", async () => {
    const history = readdirSync(join(__dirname, ".."))
        .filter(name => /^\d{13}-.+\.ts$/.test(name) && Number(name.slice(0, 13)) < 1798300000000)
        .sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:",
        synchronize: false, migrations: history });
    const runner = db.createQueryRunner();
    try {
        await db.runMigrations();
        await db.query("INSERT INTO op_sys_user(account,password,salt,full_name) VALUES ('existing','hash','salt','Existing')");
        const before = await db.query("SELECT * FROM op_sys_user WHERE account = 'existing'");
        const migration = new RepositoryManagementCommand1798300000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await runner.hasTable("op_repo_management_command")).toBe(true);
        expect(await runner.hasTable("op_repo_credential_ticket")).toBe(true);
        expect(await db.query("SELECT * FROM op_sys_user WHERE account = 'existing'")).toEqual(before);
        await migration.down(runner);
        expect(await runner.hasTable("op_repo_management_command")).toBe(false);
        expect(await db.query("SELECT * FROM op_sys_user WHERE account = 'existing'")).toEqual(before);
        await migration.up(runner);
        expect(await runner.hasTable("op_repo_management_command")).toBe(true);
    } finally {
        await runner.release();
        await db.close();
    }
});
