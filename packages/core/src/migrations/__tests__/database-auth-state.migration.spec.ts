import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { createConnection } from "typeorm";
import { DatabaseAuthState1792100000000 } from "../1792100000000-DatabaseAuthState";

const history = readdirSync(join(__dirname, "..")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
it("upgrades a complete existing schema without changing accounts and rolls back only auth state", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false, migrations: history.filter(item => item !== DatabaseAuthState1792100000000) });
    try {
        await db.runMigrations();
        await db.query("INSERT INTO op_sys_user(account,password,salt,full_name) VALUES ('existing','retained-hash','retained-salt','Existing')");
        const before = await db.query("SELECT * FROM op_sys_user");
        const runner = db.createQueryRunner(), migration = new DatabaseAuthState1792100000000();
        await migration.up(runner); await migration.up(runner);
        expect(await db.query("SELECT * FROM op_sys_user")).toEqual(before);
        expect((await runner.getTable("op_auth_state")).indices.map(index => index.name)).toContain("idx_auth_state_expires_at");
        await migration.down(runner); expect(await runner.hasTable("op_auth_state")).toBe(false);
        expect(await db.query("SELECT * FROM op_sys_user")).toEqual(before);
        await migration.up(runner); await runner.release();
    } finally { await db.close(); }
});
