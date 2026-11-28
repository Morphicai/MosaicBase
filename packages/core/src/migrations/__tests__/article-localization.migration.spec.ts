import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ArticleLocalization1791170000000 } from "../1791170000000-ArticleLocalization";

const files = readdirSync(join(__dirname, ".."))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort();
// 只跑目标迁移**之前**的迁移。用「排除目标本身」会让目标之后的迁移也执行，
// 而那些迁移假定目标已生效，会以与被测迁移无关的原因失败。
const target = files.findIndex((name) => name.startsWith("1791170000000-"));
const history = files.slice(0, target).flatMap((name) => Object.values(require(join(__dirname, "..", name)))) as any[];

/** 基线里 slug 的全局唯一索引名，本迁移要把它换成语言内复合唯一。 */
const previousSlugIndex = "IDX_f18777ad455af32bf722ade9f1";
const newIndexNames = [
    "uk_article_language_slug",
    "uk_article_translation_language",
    "idx_article_language",
    "idx_article_translation_group",
];

describe("article localization migration", () => {
    const connections: Connection[] = [];
    const open = async (includeTarget: boolean) => {
        const database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            migrations: includeTarget
                ? files.flatMap((name) => Object.values(require(join(__dirname, "..", name))))
                : history,
        });
        connections.push(database);
        return database;
    };
    afterEach(async () => {
        while (connections.length) await connections.pop()!.close();
    });

    it("backfills existing rows to zh-CN, replaces the global slug index and keeps the data", async () => {
        const database = await open(false);
        await database.runMigrations();
        await database.query("INSERT INTO op_sys_category (id,name,code) VALUES (100,'Keep category','keep-category')");
        await database.query(
            "INSERT INTO op_sys_article (id,slug,category_id,user_id) VALUES (100,'first-post',100,'1'),(101,'second-post',100,'1')",
        );

        // 迁移前：唯一约束是 slug 全局唯一，两语言不能复用同一个 slug。
        const tableBefore = await database.createQueryRunner().getTable("op_sys_article");
        expect(tableBefore!.indices.some((index) => index.name === previousSlugIndex)).toBe(true);

        const runner = database.createQueryRunner();
        await runner.startTransaction();
        await new ArticleLocalization1791170000000().up(runner);
        await runner.commitTransaction();

        // 回填：既有行一律为默认语言，且每行自成一组。
        expect(
            await database.query("SELECT id,slug,language,translation_group FROM op_sys_article ORDER BY id"),
        ).toEqual([
            { id: 100, slug: "first-post", language: "zh-CN", translation_group: "100" },
            { id: 101, slug: "second-post", language: "zh-CN", translation_group: "101" },
        ]);

        // 两列置 NOT NULL，且长度沿用迁移里的声明。
        const table = (await runner.getTable("op_sys_article"))!;
        for (const name of ["language", "translation_group"]) {
            const column = table.findColumnByName(name)!;
            expect({ name, isNullable: column.isNullable }).toEqual({ name, isNullable: false });
        }

        // 索引替换：新索引齐备、旧的全局唯一已消失。
        const indexNames = table.indices.map((index) => index.name);
        for (const name of newIndexNames) expect(indexNames).toContain(name);
        expect(indexNames).not.toContain(previousSlugIndex);

        expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]);
        await runner.release();
    });

    it("enforces slug uniqueness per language instead of globally", async () => {
        const database = await open(false);
        await database.runMigrations();
        await database.query("INSERT INTO op_sys_category (id,name,code) VALUES (200,'Category','category')");
        await database.query(
            "INSERT INTO op_sys_article (id,slug,category_id,user_id) VALUES (200,'hello-world',200,'1')",
        );

        const runner = database.createQueryRunner();
        await runner.startTransaction();
        await new ArticleLocalization1791170000000().up(runner);
        await runner.commitTransaction();

        // 同一 slug 换一种语言：新模型下必须放行。
        await database.query(
            "INSERT INTO op_sys_article (id,slug,language,translation_group,category_id,user_id) VALUES (201,'hello-world','en-US','200',200,'1')",
        );
        expect(await database.query("SELECT COUNT(*) AS total FROM op_sys_article")).toEqual([{ total: 2 }]);

        // 同一语言内重复 slug 仍被拒绝。
        await expect(
            database.query(
                "INSERT INTO op_sys_article (id,slug,language,translation_group,category_id,user_id) VALUES (202,'hello-world','en-US','202',200,'1')",
            ),
        ).rejects.toThrow(/UNIQUE constraint failed/);

        // 同一译文组内重复语言也被拒绝。
        await expect(
            database.query(
                "INSERT INTO op_sys_article (id,slug,language,translation_group,category_id,user_id) VALUES (203,'hello-world-again','en-US','200',200,'1')",
            ),
        ).rejects.toThrow(/UNIQUE constraint failed/);

        await runner.release();
    });

    it("can be run again on the same connection without error", async () => {
        const database = await open(true);
        await database.runMigrations();
        await database.query("INSERT INTO op_sys_category (id,name,code) VALUES (300,'Category','category')");
        // 迁移已随第一次 runMigrations 执行，这两列此时已是 NOT NULL。
        await database.query(
            "INSERT INTO op_sys_article (id,slug,language,translation_group,category_id,user_id) VALUES (300,'repeatable','zh-CN','300',300,'1')",
        );

        // 第二次 runMigrations 读到已执行的记录，应当跳过而不是重放 DDL。
        await expect(database.runMigrations()).resolves.toBeDefined();
        expect(await database.query("SELECT id,language,translation_group FROM op_sys_article")).toEqual([
            { id: 300, language: "zh-CN", translation_group: "300" },
        ]);
        const table = (await database.createQueryRunner().getTable("op_sys_article"))!;
        expect(
            table.indices
                .filter((index) => newIndexNames.includes(index.name))
                .map((index) => index.name)
                .sort(),
        ).toEqual([...newIndexNames].sort());
    });

    it("reverses to the global slug model, dropping extra translations and both columns", async () => {
        const database = await open(false);
        await database.runMigrations();
        await database.query("INSERT INTO op_sys_category (id,name,code) VALUES (400,'Category','category')");
        await database.query(
            "INSERT INTO op_sys_article (id,slug,category_id,user_id) VALUES (400,'shared-zh',400,'1'),(401,'shared-en',400,'1')",
        );

        const runner = database.createQueryRunner();
        await runner.startTransaction();
        await new ArticleLocalization1791170000000().up(runner);
        await runner.commitTransaction();

        // 把第二行并入第一行的译文组，制造「同组两种语言」——旧模型无处安放。
        await database.query("UPDATE op_sys_article SET translation_group='400', language='en-US' WHERE id=401");

        await runner.startTransaction();
        await new ArticleLocalization1791170000000().down(runner);
        await runner.commitTransaction();

        // 每组只保留 id 最小的那一行，其余译文在旧结构里无处安放故删除。
        expect(await database.query("SELECT id,slug FROM op_sys_article ORDER BY id")).toEqual([
            { id: 400, slug: "shared-zh" },
        ]);

        const table = (await runner.getTable("op_sys_article"))!;
        expect(table.findColumnByName("language")).toBeUndefined();
        expect(table.findColumnByName("translation_group")).toBeUndefined();
        expect(table.indices.some((index) => index.name === previousSlugIndex)).toBe(true);
        expect(table.indices.map((index) => index.name)).not.toContain("uk_article_language_slug");

        // 恢复后的全局唯一索引重新生效：同 slug 不能再插入第二行。
        await expect(
            database.query("INSERT INTO op_sys_article (id,slug,category_id,user_id) VALUES (402,'shared-zh',400,'1')"),
        ).rejects.toThrow(/UNIQUE constraint failed/);

        expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]);
        await runner.release();
    });
});
