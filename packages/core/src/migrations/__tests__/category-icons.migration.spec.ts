import { createConnection } from "typeorm";
import { CategoryIcons1794700000000 } from "../1794700000000-CategoryIcons";

it("adds icons for recognized starter categories and leaves renamed and custom categories on the fallback", async () => {
    const connection = await createConnection({ name: "category-icons", type: "better-sqlite3", database: ":memory:" });
    try {
        await connection.query("CREATE TABLE op_sys_category (id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL)");
        await connection.query("INSERT INTO op_sys_category VALUES (1, 'news', 'News'), (2, 'blog', 'Team diary'), (3, 'custom', 'Announcements')");
        const runner = connection.createQueryRunner();
        const migration = new CategoryIcons1794700000000();
        try {
            await migration.up(runner);
            expect(await connection.query("SELECT * FROM op_sys_category ORDER BY id")).toEqual([
                { id: 1, code: "news", name: "News", icon: "newspaper" },
                { id: 2, code: "blog", name: "Team diary", icon: null },
                { id: 3, code: "custom", name: "Announcements", icon: null },
            ]);
            await migration.down(runner);
            expect(await runner.hasColumn("op_sys_category", "icon")).toBe(false);
        } finally {
            await runner.release();
        }
    } finally {
        await connection.close();
    }
});
