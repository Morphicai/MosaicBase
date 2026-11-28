import { createConnection } from "typeorm";
import { EditableArticleCategories1794500000000 } from "../1794500000000-EditableArticleCategories";

it("unlocks old categories without editing their labels or changing article references", async () => {
    const connection = await createConnection({
        name: "editable-article-categories",
        type: "better-sqlite3",
        database: ":memory:",
    });
    try {
        await connection.query("CREATE TABLE op_sys_category (id INTEGER PRIMARY KEY, code TEXT, name TEXT, is_built_in INTEGER)");
        await connection.query("CREATE TABLE op_sys_article (id INTEGER PRIMARY KEY, category_id INTEGER REFERENCES op_sys_category(id))");
        await connection.query("INSERT INTO op_sys_category VALUES (1, 'news', 'My news', 1), (2, 'custom', 'My own category', 0)");
        await connection.query("INSERT INTO op_sys_article VALUES (5, 1)");
        const runner = connection.createQueryRunner();
        try {
            await new EditableArticleCategories1794500000000().up(runner);
        } finally {
            await runner.release();
        }
        expect(await connection.query("SELECT * FROM op_sys_category ORDER BY id")).toEqual([
            { id: 1, code: "news", name: "My news", is_built_in: 0 },
            { id: 2, code: "custom", name: "My own category", is_built_in: 0 },
        ]);
        expect(await connection.query("SELECT category_id FROM op_sys_article WHERE id = 5")).toEqual([{ category_id: 1 }]);
    } finally {
        await connection.close();
    }
});
