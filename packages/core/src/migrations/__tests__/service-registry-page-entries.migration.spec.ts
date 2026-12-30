import { createConnection } from "typeorm";
import { ServiceRegistryPageEntries1799100000000 } from "../1799100000000-ServiceRegistryPageEntries";

it("adds optional unique page names and leaves existing service rows usable", async () => {
    const db = await createConnection({ name: "service-page-entry-migration", type: "better-sqlite3", database: ":memory:" });
    const runner = db.createQueryRunner();
    try {
        await db.query("CREATE TABLE op_sys_service_registry (id INTEGER PRIMARY KEY, key VARCHAR(50) NOT NULL)");
        await db.query("INSERT INTO op_sys_service_registry (id, key) VALUES (1, 'reader'), (2, 'shop')");
        const migration = new ServiceRegistryPageEntries1799100000000();
        await migration.up(runner);
        await migration.up(runner);
        expect(await db.query("SELECT page_entry_name, portal_asset, commerce_binding_started FROM op_sys_service_registry ORDER BY id"))
            .toEqual(Array.from({ length: 2 }, () => ({ page_entry_name: null, portal_asset: 0, commerce_binding_started: 0 })));
        await db.query("UPDATE op_sys_service_registry SET page_entry_name = 'shop' WHERE id = 1");
        await expect(db.query("UPDATE op_sys_service_registry SET page_entry_name = 'shop' WHERE id = 2"))
            .rejects.toThrow(/UNIQUE/);
        await migration.down(runner);
        expect(await db.query("SELECT * FROM op_sys_service_registry ORDER BY id"))
            .toEqual([{ id: 1, key: "reader" }, { id: 2, key: "shop" }]);
    } finally {
        await runner.release();
        await db.close();
    }
});
