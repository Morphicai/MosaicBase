import { createConnection } from "typeorm";
import { ServiceRegistryPortalVisibility1798800000000 } from "../1798800000000-ServiceRegistryPortalVisibility";

it("adds portal_visibility with primary default and supports clean rollback", async () => {
    const connection = await createConnection({
        name: "service-registry-portal-visibility",
        type: "better-sqlite3",
        database: ":memory:",
    });
    try {
        await connection.query(
            "CREATE TABLE op_sys_service_registry (id INTEGER PRIMARY KEY, key VARCHAR(50) NOT NULL, entry_type VARCHAR(10) NOT NULL DEFAULT 'none')",
        );
        await connection.query("INSERT INTO op_sys_service_registry (id, key, entry_type) VALUES (1, 'blog', 'zone'), (2, 'orders', 'embed')");
        const runner = connection.createQueryRunner();
        const migration = new ServiceRegistryPortalVisibility1798800000000();
        try {
            await migration.up(runner);
            await migration.up(runner);
            expect(await connection.query("SELECT id, key, portal_visibility FROM op_sys_service_registry ORDER BY id")).toEqual([
                { id: 1, key: "blog", portal_visibility: "primary" },
                { id: 2, key: "orders", portal_visibility: "primary" },
            ]);
            await migration.down(runner);
            expect(await runner.hasColumn("op_sys_service_registry", "portal_visibility")).toBe(false);
        } finally {
            await runner.release();
        }
    } finally {
        await connection.close();
    }
});
