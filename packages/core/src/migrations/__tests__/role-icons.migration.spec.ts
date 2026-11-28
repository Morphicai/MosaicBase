import { createConnection } from "typeorm";
import { RoleIcons1794600000000 } from "../1794600000000-RoleIcons";

it("adds default icons to recognized roles without changing custom roles or grants", async () => {
    const connection = await createConnection({ name: "role-icons", type: "better-sqlite3", database: ":memory:" });
    try {
        await connection.query("CREATE TABLE op_sys_role (id INTEGER PRIMARY KEY, name TEXT NOT NULL)");
        await connection.query("CREATE TABLE op_sys_role_menu (role_id INTEGER REFERENCES op_sys_role(id), permission_code TEXT NOT NULL)");
        await connection.query("INSERT INTO op_sys_role VALUES (1, 'Administrator'), (3, 'Member'), (4, 'My operators'), (100, 'Operations')");
        await connection.query("INSERT INTO op_sys_role_menu VALUES (4, 'platform:deploy:read')");
        const runner = connection.createQueryRunner();
        const migration = new RoleIcons1794600000000();
        try {
            await migration.up(runner);
            expect(await connection.query("SELECT * FROM op_sys_role ORDER BY id")).toEqual([
                { id: 1, name: "Administrator", icon: "shield-check" },
                { id: 3, name: "Member", icon: "user-round" },
                { id: 4, name: "My operators", icon: null },
                { id: 100, name: "Operations", icon: null },
            ]);
            expect(await connection.query("SELECT * FROM op_sys_role_menu")).toEqual([{ role_id: 4, permission_code: "platform:deploy:read" }]);
            await migration.down(runner);
            expect(await runner.hasColumn("op_sys_role", "icon")).toBe(false);
        } finally {
            await runner.release();
        }
    } finally {
        await connection.close();
    }
});
