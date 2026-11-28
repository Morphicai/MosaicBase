import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ContentPublicationBoundary1791150000000 } from "../1791150000000-ContentPublicationBoundary";
// 只跑目标迁移**之前**的迁移，构造它的前置状态。不能用「排除目标本身」的写法：
// 那样会让目标之后的迁移也执行，而它们会改变被测迁移要断言的表结构——例如
// `ArticleLocalization1791170000000` 把 `op_sys_article.language` 置为 NOT NULL
// 后，本文件下面那些不带该列的 INSERT 会以约束错误失败，失败原因与被测迁移无关。
const files = readdirSync(join(__dirname, ".."))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort();
const target = files.findIndex((name) => name.startsWith("1791150000000-"));
const history = files.slice(0, target).flatMap((name) => Object.values(require(join(__dirname, "..", name)))) as any[];

describe("portable content publication migration", () => {
    let database: Connection;
    afterEach(async () => {
        await database?.close();
    });
    it("resets only old content and retains categories, media and auth; UUID owners can be stored", async () => {
        database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            migrations: history.filter((item) => item !== ContentPublicationBoundary1791150000000),
        });
        await database.runMigrations();
        await database.query("INSERT INTO op_sys_category (id,name,code) VALUES (100,'Keep category','keep-category')");
        await database.query(
            "INSERT INTO op_sys_article (id,slug,category_id,user_id) VALUES (100,'old-test',100,'1')",
        );
        await database.query(
            "INSERT INTO op_sys_article_version (id,article_id,version_number,title,content,status,user_id) VALUES (100,100,1,'Old','Old body','published','1')",
        );
        await database.query("UPDATE op_sys_article SET current_version_id=100,published_version_id=100 WHERE id=100");
        await database.query(
            "INSERT INTO op_sys_oss (id,url,ossKey,thumbnail_url,size,type,location,business,user_id,user_account,storage_provider,file_key) VALUES (100,'/keep.png','keep.png','',68,'image/png','','test',1,'test','minio','keep.png')",
        );
        const authBefore = await database.query("SELECT * FROM op_auth_identity_domain");
        const runner = database.createQueryRunner();
        await runner.startTransaction();
        await new ContentPublicationBoundary1791150000000().up(runner);
        await runner.commitTransaction();
        expect(await database.query("SELECT * FROM op_sys_article")).toEqual([]);
        expect(await database.query("SELECT * FROM op_sys_article_version")).toEqual([]);
        expect((await database.query("SELECT name FROM op_sys_category WHERE id=100"))[0].name).toBe("Keep category");
        expect(await database.query("SELECT * FROM op_auth_identity_domain")).toEqual(authBefore);
        const owner = randomUUID();
        await database.query("UPDATE op_sys_oss SET user_id=? WHERE id=100", [owner]);
        expect((await database.query("SELECT user_id,access_type FROM op_sys_oss WHERE id=100"))[0]).toEqual({
            user_id: owner,
            access_type: "private",
        });
        expect((await runner.getTable("op_sys_article_version")).findColumnByName("publication_meta").isNullable).toBe(
            false,
        );
        expect(await runner.query("PRAGMA foreign_key_check")).toEqual([]);
        await runner.release();
    });
});
