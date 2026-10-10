import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { OssOriginalName1791190000000 } from "../1791190000000-OssOriginalName";

const history = readdirSync(join(__dirname, ".."))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "..", name)))) as any[];

const insertRow = (database: Connection, ossKey: string, extra = "") =>
    database.query(
        `INSERT INTO op_sys_oss (url, ossKey, thumbnail_url, size, type, location, business, user_id, user_account, storage_provider, file_key${extra ? ", original_name" : ""})
         VALUES ('/u', ?, '', 1, 'image/png', '', 'admin-media', '1', 'admin', 'local', ?${extra ? ", ?" : ""})`,
        extra ? [ossKey, ossKey, extra] : [ossKey, ossKey],
    );

describe("oss original_name migration", () => {
    const connections: Connection[] = [];
    const open = async () => {
        const database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            migrations: history.filter((item) => item !== OssOriginalName1791190000000),
        });
        connections.push(database);
        await database.runMigrations();
        return database;
    };
    const migrate = async (database: Connection, direction: "up" | "down") => {
        const runner = database.createQueryRunner();
        await runner.startTransaction();
        const migration = new OssOriginalName1791190000000();
        await (direction === "up" ? migration.up(runner) : migration.down(runner));
        await runner.commitTransaction();
        await runner.release();
    };
    const hasColumn = async (database: Connection) =>
        (await database.query("PRAGMA table_info(op_sys_oss)")).some((c: any) => c.name === "original_name");
    afterEach(async () => {
        while (connections.length) await connections.pop()!.close();
    });

    it("adds a nullable column and leaves existing rows untouched (no guessed names)", async () => {
        const database = await open();
        await insertRow(database, "old-__AI__.png");
        expect(await hasColumn(database)).toBe(false);

        await migrate(database, "up");

        expect(await hasColumn(database)).toBe(true);
        const [row] = await database.query("SELECT ossKey, original_name FROM op_sys_oss");
        expect(row).toEqual({ ossKey: "old-__AI__.png", original_name: null });
    });

    it("stores a UTF-8 original name next to the path-safe key", async () => {
        const database = await open();
        await migrate(database, "up");
        await insertRow(database, "1-abc-__AI__-__.png", "百变AI助手-封面.png");
        const [row] = await database.query("SELECT ossKey, original_name FROM op_sys_oss");
        expect(row.original_name).toBe("百变AI助手-封面.png");
        expect(row.ossKey).toBe("1-abc-__AI__-__.png");
    });

    it("is idempotent when run twice", async () => {
        const database = await open();
        await migrate(database, "up");
        await expect(migrate(database, "up")).resolves.toBeUndefined();
        expect(await hasColumn(database)).toBe(true);
    });

    it("down drops the column and keeps the rows", async () => {
        const database = await open();
        await migrate(database, "up");
        await insertRow(database, "k.png", "名.png");
        await migrate(database, "down");
        expect(await hasColumn(database)).toBe(false);
        expect(await database.query("SELECT ossKey FROM op_sys_oss")).toEqual([{ ossKey: "k.png" }]);
    });
});
