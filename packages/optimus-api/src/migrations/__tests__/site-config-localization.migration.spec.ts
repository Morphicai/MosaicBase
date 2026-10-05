import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { parseSiteConfig, resolveSiteConfig } from "@optimus/site-contract";
import { SiteConfigLocalization1791180000000 } from "../1791180000000-SiteConfigLocalization";

const history = readdirSync(join(__dirname, ".."))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "..", name)))) as any[];

/** 本变更之前的扁平形状——迁移要把它重塑成语言化结构。 */
const legacy = {
    name: "Legacy site",
    description: "Original description",
    publicUrl: "https://legacy.example.com",
    logoUrl: "/api/proxy/file/logo.png",
    home: {
        eyebrow: "EYEBROW",
        title: "Hero title",
        description: "Hero description",
        imageUrl: "/api/proxy/file/hero.png",
        action: { label: "Go", href: "/blog" },
        highlights: [{ title: "H1", description: "D1" }],
    },
    navigation: [{ label: "Home", href: "/" }],
    footer: { text: "Footer text", links: [{ label: "J", href: "/blog" }] },
    seo: { title: "SEO title", description: "SEO description", imageUrl: "/social.png" },
};

describe("site config localization migration", () => {
    const connections: Connection[] = [];
    const open = async () => {
        const database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            migrations: history.filter((item) => item !== SiteConfigLocalization1791180000000),
        });
        connections.push(database);
        return database;
    };
    const seed = async (database: Connection, config: unknown = legacy) => {
        await database.query("INSERT INTO op_sys_site (`key`, config, updated_by) VALUES ('main', ?, '1')", [
            JSON.stringify(config),
        ]);
    };
    const stored = async (database: Connection) =>
        JSON.parse((await database.query("SELECT config FROM op_sys_site WHERE `key` = 'main'"))[0].config);
    const migrate = async (database: Connection, direction: "up" | "down") => {
        const runner = database.createQueryRunner();
        await runner.startTransaction();
        const migration = new SiteConfigLocalization1791180000000();
        await (direction === "up" ? migration.up(runner) : migration.down(runner));
        await runner.commitTransaction();
        await runner.release();
    };
    afterEach(async () => {
        while (connections.length) await connections.pop()!.close();
    });

    it("reshapes the flat legacy config into the default language without losing content", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database);
        await migrate(database, "up");

        const shaped = await stored(database);
        expect({ defaultLanguage: shaped.defaultLanguage, enabledLanguages: shaped.enabledLanguages }).toEqual({
            defaultLanguage: "zh-CN",
            enabledLanguages: ["zh-CN", "en-US"],
        });

        // 语言中立字段留在顶层，且不再出现在语言文案里。
        expect({ publicUrl: shaped.publicUrl, logoUrl: shaped.logoUrl, seo: shaped.seo }).toEqual({
            publicUrl: "https://legacy.example.com",
            logoUrl: "/api/proxy/file/logo.png",
            seo: { imageUrl: "/social.png" },
        });
        expect(Object.keys(shaped)).not.toContain("name");
        expect(Object.keys(shaped)).not.toContain("home");

        // 可运营文案整体搬进 copy['zh-CN']，一条不丢。
        const copy = shaped.copy["zh-CN"];
        expect(copy.name).toBe("Legacy site");
        expect(copy.description).toBe("Original description");
        expect(copy.home).toEqual(legacy.home);
        expect(copy.navigation).toEqual(legacy.navigation);
        expect(copy.footer).toEqual(legacy.footer);
        expect(copy.seo).toEqual({ title: "SEO title", description: "SEO description" });

        // 重塑后的载荷必须能被收紧过的契约读出来——这是迁移与契约同步的证据。
        const parsed = parseSiteConfig(shaped);
        expect(parsed.copy["zh-CN"].home.title).toBe("Hero title");
        expect(resolveSiteConfig(parsed).name).toBe("Legacy site");
    });

    it("keeps the default language copy when run again instead of overwriting it", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database);
        await migrate(database, "up");

        // 模拟运营者在迁移后编辑了默认语言文案，再执行一次迁移。
        const edited = await stored(database);
        edited.copy["zh-CN"].name = "Edited after migration";
        await database.query("UPDATE op_sys_site SET config = ? WHERE `key` = 'main'", [JSON.stringify(edited)]);
        await migrate(database, "up");

        expect((await stored(database)).copy["zh-CN"].name).toBe("Edited after migration");
    });

    it("leaves a row untouched when there is no stored configuration", async () => {
        const database = await open();
        await database.runMigrations();
        await migrate(database, "up");
        expect(await database.query("SELECT `key` FROM op_sys_site")).toEqual([]);
    });

    it("restores the flat shape on down, keeping neutral fields and the default language copy", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database);
        await migrate(database, "up");

        // 迁移后运营者又加了第二种语言的文案——旧结构放不下，回滚时应丢弃而不是报错。
        const shaped = await stored(database);
        shaped.copy["en-US"] = { ...shaped.copy["zh-CN"], name: "English site" };
        await database.query("UPDATE op_sys_site SET config = ? WHERE `key` = 'main'", [JSON.stringify(shaped)]);

        await migrate(database, "down");
        const flat = await stored(database);
        expect(flat).toEqual(legacy);
        expect(flat).not.toHaveProperty("copy");
        expect(flat).not.toHaveProperty("defaultLanguage");
    });
});
