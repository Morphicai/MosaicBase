import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { RetireDemoActivity1791670000000 } from "../1791670000000-RetireDemoActivity";
import { insertIgnore, selectAll } from "../schema/portable-data";
import { serviceRegistrySeed } from "../../shared/database/seed-definitions";
import { ServiceRegistryEntity } from "../../system/service-ops/service-registry.entity";

const migrations = readdirSync(join(__dirname, ".."))
    .filter(name => /^\d{13}-.+\.ts$/.test(name))
    .sort().flatMap(name => Object.values(require(join(__dirname, "..", name)))) as any[];

describe("retired activity example migration", () => {
    let database: Connection;
    beforeEach(async () => {
        database = await createConnection({
            name: randomUUID(), type: "better-sqlite3", database: ":memory:",
            synchronize: false, entities: [ServiceRegistryEntity],
            migrations: migrations.filter(item => item !== RetireDemoActivity1791670000000),
        });
        await database.runMigrations();
    });
    afterEach(async () => { await database.close(); });

    it("deletes only the retired namespace and test collection, preserving business services and grants", async () => {
        const runner = database.createQueryRunner();
        const retired = "demo-activity";
        const services = [retired, "partner-service", "marketing-service", "order-service", "demo-activity-other"];
        for (const key of services) {
            await insertIgnore(runner, "op_sys_service_registry", {
                key, name: key, base_url: "https://services.example/" + key,
                scope: key, entry_type: "embed", parent_key: key === "order-service" ? retired : null,
            });
            await insertIgnore(runner, "op_sys_service_manifest_history", { service_key: key, fingerprint: key });
        }
        for (const collection of ["demo-activity-config", "customer-config", "demo-activity-config-other"]) {
            await insertIgnore(runner, "op_sys_dictionary_collection", { name: collection, display_name: collection });
            await insertIgnore(runner, "op_sys_dictionary", { collection, key: "title", value: JSON.stringify({ title: collection }) });
        }
        for (const permission of ["demo-activity:app:read", "demo-activity:app:write", "partner-service:partner:read", "order-service:product:write", "platform:dictionary:write", "demo-activity-other:app:read"]) {
            await insertIgnore(runner, "op_sys_role_menu", { role_id: 1, permission_code: permission });
        }

        const before = await selectAll(runner, "op_sys_service_registry");
        const migration = new RetireDemoActivity1791670000000();
        await runner.startTransaction();
        await migration.up(runner);
        await runner.commitTransaction();
        const after = await selectAll(runner, "op_sys_service_registry");
        expect(after).toEqual(before.filter(row => row.key !== retired).map(row => row.parent_key === retired ? { ...row, parent_key: null } : row));
        expect((await selectAll(runner, "op_sys_service_manifest_history")).map(row => row.service_key)).toEqual(services.filter(key => key !== retired));
        expect((await selectAll(runner, "op_sys_dictionary")).map(row => row.collection)).toEqual(["customer-config", "demo-activity-config-other"]);
        expect((await selectAll(runner, "op_sys_dictionary_collection")).map(row => row.name)).toEqual(["customer-config", "demo-activity-config-other"]);
        expect((await selectAll(runner, "op_sys_role_menu")).map(row => row.permission_code)).toEqual(["partner-service:partner:read", "order-service:product:write", "platform:dictionary:write", "demo-activity-other:app:read"]);

        await migration.up(runner);
        expect(await selectAll(runner, "op_sys_service_registry")).toEqual(after);
        await runner.release();
    });

    it("current installation registry seeds cannot recreate the retired entry", async () => {
        const runner = database.createQueryRunner();
        await new RetireDemoActivity1791670000000().up(runner);
        for (const row of serviceRegistrySeed.rows) {
            await insertIgnore(runner, "op_sys_service_registry", {
                key: row.key, name: row.name, base_url: row.baseUrl,
                scope: row.scope, entry_type: row.entryType,
            });
        }
        expect((await selectAll(runner, "op_sys_service_registry")).map(row => row.key)).not.toContain("demo-activity");
        await runner.release();
    });

    it("rollback explicitly refuses to invent deleted demonstration data", async () => {
        await expect(new RetireDemoActivity1791670000000().down()).rejects.toThrow("cannot be restored");
    });
});
