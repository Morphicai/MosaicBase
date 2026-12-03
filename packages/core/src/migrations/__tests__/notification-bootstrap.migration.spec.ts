import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { ConnectionOptions, createConnection } from "typeorm";
import { NotificationBootstrap1796000000000 } from "../1796000000000-NotificationBootstrap";
import { NotificationSceneBindings1796000300000 } from "../1796000300000-NotificationSceneBindings";
import { NotificationDirectRoutes1796000800000 } from "../1796000800000-NotificationDirectRoutes";
import { NotificationSceneEntity, NotificationTemplateRevisionEntity } from "../../system/messaging/notification-configuration.entity";
import { NotificationDirectRouteEntity } from "../../system/messaging/notification-direct-route.entity";

const dialects: Pick<ConnectionOptions, "type">[] = [{ type: "better-sqlite3" }];
if (process.env.MESSAGE_TEST_POSTGRES_PORT) dialects.push({ type: "postgres" });
if (process.env.MESSAGE_TEST_MYSQL_PORT) dialects.push({ type: "mysql" });

describe.each(dialects)("notification bootstrap on $type", ({ type }) => {
    it("installs disabled scenes and bilingual templates without overwriting existing configuration", async () => {
        const options = type === "better-sqlite3" ? { type, database: ":memory:" } : {
            type, host: "127.0.0.1", username: "mosaic_test", password: "fixture-only", database: "mosaic_test",
            port: Number(type === "postgres" ? process.env.MESSAGE_TEST_POSTGRES_PORT : process.env.MESSAGE_TEST_MYSQL_PORT),
        };
        const connection = await createConnection({
            ...options, name: randomUUID(), synchronize: false,
            entities: [NotificationSceneEntity, NotificationTemplateRevisionEntity, NotificationDirectRouteEntity],
        } as ConnectionOptions);
        const migration = new NotificationBootstrap1796000000000();
        const bindings = new NotificationSceneBindings1796000300000();
        const directRoutes = new NotificationDirectRoutes1796000800000();
        const runner = connection.createQueryRunner();
        try {
            // The versioned migration is also used to upgrade instances that already
            // have a platform database; it has no dependency on or mutation of those tables.
            await runner.query("CREATE TABLE msg_fixture_existing (id int PRIMARY KEY)");
            await runner.query("INSERT INTO msg_fixture_existing (id) VALUES (1)");
            await migration.up(runner);
            await bindings.up(runner);

            const scenes = connection.getRepository(NotificationSceneEntity);
            const templates = connection.getRepository(NotificationTemplateRevisionEntity);
            expect(await scenes.find({ order: { sceneKey: "ASC" } })).toEqual([
                expect.objectContaining({ sceneKey: "admin-invitation", authSlot: "invitation-link", enabled: false, builtIn: true, revision: 1, activeBinding: null }),
                expect.objectContaining({ sceneKey: "admin-invitation-verification", authSlot: "verification-code", enabled: false, builtIn: true, revision: 1, activeBinding: null }),
            ]);
            for (const template of await templates.find()) {
                expect(template.revision).toBe(1);
                expect(template.published).toBe(true);
                expect(Object.keys(template.variants).sort()).toEqual(["en-US", "zh-CN"]);
                expect(Object.values(template.variants).every(value => value.subject && value.body)).toBe(true);
            }
            expect(await templates.count()).toBe(2);
            await scenes.update("admin-invitation", { name: "Changed by operator" });
            await migration.up(runner);
            expect((await scenes.findOneOrFail("admin-invitation")).name).toBe("Changed by operator");
            expect(await templates.count()).toBe(2);
            await expect(templates.insert({
                id: "different-id", templateKey: "admin-invitation", revision: 1, variants: {},
            })).rejects.toThrow();
            await directRoutes.up(runner);
            const routes = connection.getRepository(NotificationDirectRouteEntity);
            expect(await routes.count()).toBe(0);
            const route = { environment: "default", channel: "email" as const, connectionId: randomUUID(), revision: 1 };
            await routes.insert(route);
            await routes.insert({ ...route, environment: "staging", connectionId: null });
            await routes.insert({ ...route, channel: "sms", connectionId: null });
            await expect(routes.insert(route)).rejects.toThrow();
            await directRoutes.up(runner);
            expect(await routes.count()).toBe(3);
            expect(await routes.findOne({ environment: "default", channel: "email" })).toEqual(route);
            await directRoutes.down(runner);
            expect(await runner.hasTable("op_msg_direct_route")).toBe(false);
            expect(await runner.query("SELECT id FROM msg_fixture_existing")).toEqual([{ id: 1 }]);
        } finally {
            if (await runner.hasTable("op_msg_direct_route")) await directRoutes.down(runner);
            await bindings.down(runner);
            await migration.down(runner);
            await runner.query("DROP TABLE msg_fixture_existing");
            await runner.release();
            await connection.close();
        }
    });
});
