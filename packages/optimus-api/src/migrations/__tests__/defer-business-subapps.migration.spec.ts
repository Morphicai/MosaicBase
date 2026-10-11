import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { DeferBusinessSubapps1791690000000 } from "../1791690000000-DeferBusinessSubapps";
import { insertIgnore, selectAll } from "../schema/portable-data";
import { ServiceRegistryEntity } from "../../system/service-ops/service-registry.entity";
import { ServiceRegistryService } from "../../system/service-ops/service-registry.service";

const migrations = readdirSync(join(__dirname, ".."))
    .filter(name => /^\d{13}-.+\.ts$/.test(name))
    .sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];
const deferred = ["partner-service", "marketing-service", "order-service"];

describe("deferred business registrations migration", () => {
    let database: Connection;
    beforeEach(async () => {
        database = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false,
            entities: [ServiceRegistryEntity], migrations: migrations.filter(item => item !== DeferBusinessSubapps1791690000000),
        });
        await database.runMigrations();
    });
    afterEach(async () => { await database.close(); });

    it("withdraws exactly three registrations and histories while preserving grants, content and unrelated services", async () => {
        const runner = database.createQueryRunner();
        const keys = [...deferred, "partner-service-custom", "customer-child"];
        for (const key of keys) {
            await insertIgnore(runner, "op_sys_service_registry", {
                key, name: key, scope: key, base_url: "https://service.example", entry_type: "embed",
                parent_key: key === "customer-child" ? "partner-service" : null,
            });
            await insertIgnore(runner, "op_sys_service_manifest_history", { service_key: key, fingerprint: key });
        }
        for (const code of ["partner-service:partner:read", "marketing-service:activity:read", "order-service:product:write", "platform:i18n:read"]) {
            await insertIgnore(runner, "op_sys_role_menu", { role_id: 1, permission_code: code });
        }
        await insertIgnore(runner, "op_sys_dictionary_collection", { name: "customer-content", display_name: "业务数据" });
        await insertIgnore(runner, "op_sys_dictionary", { collection: "customer-content", key: "body", value: JSON.stringify({ text: "中文业务内容" }) });
        const before = await selectAll(runner, "op_sys_service_registry");
        const grants = await selectAll(runner, "op_sys_role_menu"), content = await selectAll(runner, "op_sys_dictionary");
        const migration = new DeferBusinessSubapps1791690000000();
        await runner.startTransaction(); await migration.up(runner); await runner.commitTransaction();
        const after = await selectAll(runner, "op_sys_service_registry");
        expect(after).toEqual(before.filter(row => !deferred.includes(row.key)).map(row => row.parent_key === "partner-service" ? { ...row, parent_key: null } : row));
        expect((await selectAll(runner, "op_sys_service_manifest_history")).map(row => row.service_key)).toEqual(["partner-service-custom", "customer-child"]);
        expect(await selectAll(runner, "op_sys_role_menu")).toEqual(grants);
        expect(await selectAll(runner, "op_sys_dictionary")).toEqual(content);
        await migration.up(runner);
        expect(await selectAll(runner, "op_sys_service_registry")).toEqual(after);

        const registry = new ServiceRegistryService(database.getRepository(ServiceRegistryEntity), { emit: jest.fn() } as any);
        await registry.onApplicationBootstrap(); await registry.onApplicationBootstrap();
        expect(await selectAll(runner, "op_sys_service_registry")).toEqual(after);
        for (const key of deferred) {
            expect(await registry.getRawByKey(key)).toBeUndefined();
            expect(ServiceRegistryService.findEmbedNode(await registry.listEmbedEntries(), key)).toBeUndefined();
            expect(await registry.resolveGatewayTarget(key.replace("-service", ""), "admin")).toBeNull();
        }
        await runner.release();
    });

    it("does not restore unaccepted applications on rollback", async () => {
        await expect(new DeferBusinessSubapps1791690000000().down()).rejects.toThrow("re-onboarded after acceptance");
    });
});
