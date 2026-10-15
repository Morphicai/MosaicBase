import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { createConnection } from "typeorm";
import { AdminCredentialVersion1792000000000 } from "../1792000000000-AdminCredentialVersion";

const migrations = readdirSync(join(__dirname, "..")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
it("credential migration preserves existing account data and is repeatable", async () => {
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false, migrations: migrations.filter(item => item !== AdminCredentialVersion1792000000000) });
    try {
        await db.runMigrations();
        await db.query("INSERT INTO op_sys_user(account,password,salt,full_name) VALUES (?, ?, ?, ?)", ["existing", "retained-hash", "retained-salt", "Existing"]);
        const before = (await db.query("SELECT * FROM op_sys_user"))[0];
        const runner = db.createQueryRunner(), migration = new AdminCredentialVersion1792000000000();
        await migration.up(runner); await migration.up(runner);
        expect((await db.query("SELECT * FROM op_sys_user"))[0]).toEqual({ ...before, credential_version: 0 });
        await migration.down(runner);
        expect((await db.query("SELECT * FROM op_sys_user"))[0]).toEqual(before);
        await migration.up(runner); await runner.release();
    } finally { await db.close(); }
});
