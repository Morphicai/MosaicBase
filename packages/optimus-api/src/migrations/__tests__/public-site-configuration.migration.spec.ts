import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { createConnection, Connection } from "typeorm";
import { PublicSiteConfiguration1791160000000 } from "../1791160000000-PublicSiteConfiguration";
const migrations = readdirSync(join(__dirname, "..")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
describe("public site configuration migration", () => {
    let database: Connection;
    afterEach(async () => { await database?.close(); });
    it("removes only identified built-in site templates and their permissions", async () => {
        database = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false, migrations: migrations.filter(item => item !== PublicSiteConfiguration1791160000000) });
        await database.runMigrations();
        for (const [id, key, builtin] of [[50, "site_name", 1], [51, "my-document", 0], [52, "site_description", 0], [53, "other-module", 1]]) {
            await database.query("INSERT INTO op_sys_document(id,doc_key,source,type,content,user_id,description,is_built_in) VALUES(?,?,'test','text','Keep',1,'Test',?)", [id, key, builtin]);
            await database.query("INSERT INTO op_sys_document_perm(id,document_id) VALUES(?,?)", [id, id]);
        }
        const runner = database.createQueryRunner(); await runner.startTransaction(); await new PublicSiteConfiguration1791160000000().up(runner); await runner.commitTransaction();
        expect(await database.query("SELECT id FROM op_sys_document ORDER BY id")).toEqual([{ id: 51 }, { id: 52 }, { id: 53 }]);
        expect(await database.query("SELECT document_id FROM op_sys_document_perm ORDER BY id")).toEqual([{ document_id: 51 }, { document_id: 52 }, { document_id: 53 }]);
        expect(await runner.hasTable("op_sys_site")).toBe(true); expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]); await runner.release();
    });
});
