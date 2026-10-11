import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection, QueryRunner } from "typeorm";
import { EnglishBootstrapLabels1791680000000 } from "../1791680000000-EnglishBootstrapLabels";
import { insertIgnore, selectAll } from "../schema/portable-data";
import { ServiceRegistryEntity } from "../../system/service-ops/service-registry.entity";

const history = readdirSync(join(__dirname, ".."))
    .filter(name => /^\d{13}-.+\.ts$/.test(name))
    .sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];

describe("English bootstrap labels upgrade", () => {
    let database: Connection, runner: QueryRunner;
    beforeEach(async () => {
        database = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ServiceRegistryEntity], migrations: history.filter(item => item !== EnglishBootstrapLabels1791680000000),
        });
        await database.runMigrations();
        runner = database.createQueryRunner();
    });
    afterEach(async () => { await runner.release(); await database.close(); });

    it("changes only untouched default fields while preserving content, credentials, grants and custom names", async () => {
        await insertIgnore(runner, "op_sys_role", { id: 1, name: "管理员", remark: "系统管理员，拥有所有权限" });
        await insertIgnore(runner, "op_sys_role", { id: 2, name: "自定义编辑组", remark: "运营人员，拥有内容管理权限" });
        await insertIgnore(runner, "op_sys_role", { id: 3, name: "普通用户", remark: "客户自定义说明" });
        await insertIgnore(runner, "op_sys_role", { id: 4, name: "管理员", remark: "客户的角色" });
        for (const id of [1, 2]) await insertIgnore(runner, "op_sys_user", {
            id, account: `operator-${id}`, password: "test-hash", salt: "test-salt", type: id === 1 ? 0 : 1, full_name: "系统管理员",
        });
        for (const [key, menu] of [["partner-service", "合伙人服务"], ["order-service", "我的订单"], ["custom-service", "合伙人服务"]]) {
            await insertIgnore(runner, "op_sys_service_registry", { key, name: key, menu_title: menu, base_url: "https://service.example", scope: key });
        }
        await insertIgnore(runner, "op_sys_role_menu", { role_id: 2, permission_code: "platform:article:read" });
        await insertIgnore(runner, "op_sys_user_role", { user_id: 2, role_id: 2 });
        await insertIgnore(runner, "op_sys_site", { key: "main", updated_by: "1", config: JSON.stringify({ defaultLanguage: "zh-CN", copy: { "zh-CN": { name: "自定义中文站" } } }) });
        await insertIgnore(runner, "op_sys_category", { id: 1, name: "中文分类", code: "custom" });
        await insertIgnore(runner, "op_sys_article", { id: 1, slug: "chinese-content", category_id: 1, user_id: "1", language: "zh-CN", translation_group: "1" });
        await insertIgnore(runner, "op_sys_article_version", { article_id: 1, version_number: 1, title: "中文博客", content: "中文正文保持中文", publication_meta: JSON.stringify({ slug: "chinese-content", categoryId: 1 }), status: "draft", user_id: "1" });
        const tables = ["op_sys_site", "op_sys_category", "op_sys_article", "op_sys_article_version", "op_sys_role_menu", "op_sys_user_role"];
        const before = await Promise.all(tables.map(table => selectAll(runner, table)));
        const users = await selectAll(runner, "op_sys_user");
        const services = await selectAll(runner, "op_sys_service_registry");
        const migration = new EnglishBootstrapLabels1791680000000();
        await runner.startTransaction();
        await migration.up(runner);
        await runner.commitTransaction();
        expect(await selectAll(runner, "op_sys_role")).toEqual(expect.arrayContaining([
            expect.objectContaining({ id: 1, name: "Administrator", remark: "System administration and resource access" }),
            expect.objectContaining({ id: 2, name: "自定义编辑组", remark: "Content editing and publishing" }),
            expect.objectContaining({ id: 3, name: "Member", remark: "客户自定义说明" }),
            expect.objectContaining({ id: 4, name: "管理员", remark: "客户的角色" }),
        ]));
        expect(await selectAll(runner, "op_sys_user")).toEqual(users.map(row => row.id === 1 ? { ...row, full_name: "System administrator" } : row));
        expect(await selectAll(runner, "op_sys_service_registry")).toEqual(services.map(row => row.key === "partner-service" ? { ...row, menu_title: "Partner service" } : row));
        expect(await Promise.all(tables.map(table => selectAll(runner, table)))).toEqual(before);
        const after = await Promise.all(["op_sys_role", "op_sys_user", "op_sys_service_registry"].map(table => selectAll(runner, table)));
        await migration.up(runner);
        expect(await Promise.all(["op_sys_role", "op_sys_user", "op_sys_service_registry"].map(table => selectAll(runner, table)))).toEqual(after);
    });

    it("upgrades the historical Auth boundary by its stable key and leaves custom boundary names alone", async () => {
        await database.query("UPDATE op_auth_identity_domain SET name = '默认 C端用户目录' WHERE domain_key = 'default-client-users'");
        await database.query("UPDATE op_auth_realm SET name = '默认 C端认证入口' WHERE realm_key = 'default-client'");
        const domains = await selectAll(runner, "op_auth_identity_domain"), realms = await selectAll(runner, "op_auth_realm");
        expect(domains).toHaveLength(1); expect(realms).toHaveLength(1);
        const migration = new EnglishBootstrapLabels1791680000000();
        await migration.up(runner);
        expect(await selectAll(runner, "op_auth_identity_domain")).toEqual(domains.map(row => ({ ...row, name: "Default client user directory" })));
        expect(await selectAll(runner, "op_auth_realm")).toEqual(realms.map(row => ({ ...row, name: "Default client login" })));
        await database.query("UPDATE op_auth_realm SET name = '客户登录入口' WHERE realm_key = 'default-client'");
        await migration.up(runner);
        await migration.down(runner);
        expect((await selectAll(runner, "op_auth_identity_domain"))[0].name).toBe("默认 C端用户目录");
        expect((await selectAll(runner, "op_auth_realm"))[0].name).toBe("客户登录入口");
    });
});
