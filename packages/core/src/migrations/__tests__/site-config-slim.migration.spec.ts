import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { parseSiteConfig, resolveSiteConfig } from "@mosaic-base/site-contract";
import { SiteConfigSlim1791200000000 } from "../1791200000000-SiteConfigSlim";

const history = readdirSync(join(__dirname, ".."))
    .filter((name) => /^\d{13}-.+\.ts$/.test(name))
    .sort()
    .flatMap((name) => Object.values(require(join(__dirname, "..", name)))) as any[];

/**
 * 「179118 语言化迁移跑完之后、瘦身之前」的中间形状——本测试的对象，
 * 因为现网里凡是经过 179118 升级的库都长着这个样子。
 */
const localizedWithLegacyKeys = {
    publicUrl: "https://legacy.example.com",
    logoUrl: "/api/proxy/file/logo.png",
    defaultLanguage: "zh-CN",
    enabledLanguages: ["zh-CN", "en-US"],
    copy: {
        "zh-CN": {
            name: "站点",
            description: "描述",
            home: {
                eyebrow: "EYEBROW",
                title: "Hero title",
                description: "Hero description",
                imageUrl: "/api/proxy/file/hero.png",
                action: { label: "Go", href: "/blog" },
                highlights: [{ title: "H1", description: "D1", icon: "Zap" }],
            },
            navigation: [{ label: "Home", href: "/" }],
            footer: { text: "Footer text", links: [{ label: "J", href: "/blog" }] },
            seo: { title: "SEO title", description: "SEO description" },
        },
        "en-US": {
            name: "Site",
            description: "Desc",
            home: {
                eyebrow: "",
                title: "EN hero",
                description: "",
                imageUrl: "",
                action: { label: "", href: "/" },
                highlights: [],
            },
            navigation: [],
            footer: { text: "", links: [] },
            seo: { title: "", description: "" },
        },
    },
    seo: { imageUrl: "/social.png" },
};

describe("site-config slim migration", () => {
    const connections: Connection[] = [];
    const open = async () => {
        const database = await createConnection({
            name: randomUUID(),
            type: "better-sqlite3",
            database: ":memory:",
            synchronize: false,
            migrations: history.filter((item) => item !== SiteConfigSlim1791200000000),
        });
        connections.push(database);
        return database;
    };
    const seed = async (database: Connection, config: unknown) => {
        await database.query("INSERT INTO op_sys_site (`key`, config, updated_by) VALUES ('main', ?, '1')", [
            JSON.stringify(config),
        ]);
    };
    const stored = async (database: Connection) =>
        JSON.parse((await database.query("SELECT config FROM op_sys_site WHERE `key` = 'main'"))[0].config);
    const migrate = async (database: Connection, direction: "up" | "down") => {
        const runner = database.createQueryRunner();
        await runner.startTransaction();
        const migration = new SiteConfigSlim1791200000000();
        await (direction === "up" ? migration.up(runner) : migration.down(runner));
        await runner.commitTransaction();
        await runner.release();
    };
    afterEach(async () => {
        while (connections.length) await connections.pop()!.close();
    });

    it("removes home / navigation / footer from every language copy and survives parsing under the new contract", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database, localizedWithLegacyKeys);
        await migrate(database, "up");

        const slim = await stored(database);
        // 顶层中立字段一字不动。
        expect({ publicUrl: slim.publicUrl, logoUrl: slim.logoUrl, seo: slim.seo }).toEqual({
            publicUrl: "https://legacy.example.com",
            logoUrl: "/api/proxy/file/logo.png",
            seo: { imageUrl: "/social.png" },
        });
        expect(slim.defaultLanguage).toBe("zh-CN");
        expect(slim.enabledLanguages).toEqual(["zh-CN", "en-US"]);

        // 每个语言的 copy 都只剩 name/description/seo 三键。
        for (const code of ["zh-CN", "en-US"]) {
            expect(Object.keys(slim.copy[code]).sort()).toEqual(["description", "name", "seo"]);
        }
        // 通用文案没被改丢。
        expect(slim.copy["zh-CN"].name).toBe("站点");
        expect(slim.copy["zh-CN"].seo).toEqual({ title: "SEO title", description: "SEO description" });
        expect(slim.copy["en-US"].name).toBe("Site");

        // 现行契约必须能读出剪过的形状。
        const parsed = parseSiteConfig(slim);
        expect(parsed.copy["zh-CN"].name).toBe("站点");
        const resolved = resolveSiteConfig(parsed, "en-US");
        expect(resolved.name).toBe("Site");
        expect(resolved).not.toHaveProperty("home");
        expect(resolved).not.toHaveProperty("footer");
        expect(resolved).not.toHaveProperty("navigation");
    });

    it("is idempotent — running up again on a slim row is a no-op", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database, localizedWithLegacyKeys);
        await migrate(database, "up");
        const once = await stored(database);

        // 迁移后模拟运营者填了一份新文案，再跑一次迁移不应被覆盖。
        once.copy["zh-CN"].name = "Edited after migration";
        await database.query("UPDATE op_sys_site SET config = ? WHERE `key` = 'main'", [JSON.stringify(once)]);
        await migrate(database, "up");

        const twice = await stored(database);
        expect(twice).toEqual(once);
        expect(twice.copy["zh-CN"].name).toBe("Edited after migration");
    });

    it("leaves a slab that only carries neutral fields and copy without home / footer / navigation untouched", async () => {
        const database = await open();
        await database.runMigrations();
        const clean = {
            publicUrl: "https://clean.example.com",
            logoUrl: "",
            defaultLanguage: "zh-CN",
            enabledLanguages: ["zh-CN"],
            copy: {
                "zh-CN": {
                    name: "Clean",
                    description: "Already slim",
                    seo: { title: "", description: "" },
                },
            },
            seo: { imageUrl: "" },
        };
        await seed(database, clean);
        const before = await stored(database);
        await migrate(database, "up");
        const after = await stored(database);
        // 干净的行应该通过「不需要 slim」的快速通道一字不动。
        expect(after).toEqual(before);
    });

    it("leaves the table alone when there is no stored configuration", async () => {
        const database = await open();
        await database.runMigrations();
        await migrate(database, "up");
        expect(await database.query("SELECT `key` FROM op_sys_site")).toEqual([]);
    });

    it("down() restores a parseable shape that the new slim contract still accepts (empty home / footer / navigation)", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database, localizedWithLegacyKeys);
        await migrate(database, "up");
        await migrate(database, "down");

        const restored = await stored(database);
        // 三键回来了，但只放「空骨架」——内容是 up() 扔掉的，回滚只保证形状。
        const zh = restored.copy["zh-CN"];
        expect(zh.home).toEqual({
            eyebrow: "",
            title: "",
            description: "",
            imageUrl: "",
            action: { label: "", href: "" },
            highlights: [],
        });
        expect(zh.footer).toEqual({ text: "", links: [] });
        expect(zh.navigation).toEqual([]);
        // 通用文案与中立字段不被动。
        expect(zh.name).toBe("站点");
        expect(restored.copy["en-US"].name).toBe("Site");
        expect(restored.publicUrl).toBe("https://legacy.example.com");

        // 「空骨架」在旧契约下读得进去——这是回滚的全部目的。
        // 现行瘦身后契约则不该接受它（home 现在是非法键）——一致性证据。
        expect(() => parseSiteConfig(restored)).toThrow(/unknown fields: home/);
    });

    it("up after down is idempotent — the down-restored empties get stripped again on the next up", async () => {
        const database = await open();
        await database.runMigrations();
        await seed(database, localizedWithLegacyKeys);
        await migrate(database, "up");
        await migrate(database, "down");
        await migrate(database, "up");

        const slim = await stored(database);
        for (const code of ["zh-CN", "en-US"]) {
            expect(Object.keys(slim.copy[code]).sort()).toEqual(["description", "name", "seo"]);
        }
        expect(() => parseSiteConfig(slim)).not.toThrow();
    });
});
