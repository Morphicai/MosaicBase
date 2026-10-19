import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceRegistryService } from "../service-registry.service";
import { ServiceProbeService } from "../service-probe.service";

const migrationPath = join(__dirname, "../../../migrations");
const migrations = readdirSync(migrationPath).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort()
    .flatMap(name => Object.values(require(join(migrationPath, name)))) as any[];

describe("application operations on isolated migrated SQLite", () => {
    let connection: Connection, registry: ServiceRegistryService;
    const entry = { name: "Original", baseUrl: "http://127.0.0.1:8186", healthPath: "/health", enabled: true };
    beforeEach(async () => {
        connection = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [ServiceRegistryEntity], migrations, synchronize: false });
        await connection.runMigrations({ transaction: "each" });
        registry = new ServiceRegistryService(connection.getRepository(ServiceRegistryEntity), { emit: async () => undefined } as any);
    });
    afterEach(async () => { if (connection?.isConnected) await connection.close(); });

    it("rejects stale configuration without overwriting the newer edit", async () => {
        const first = await registry.upsert("ops-example", entry, "first", {expectedRevision:0});
        const baseline={expectedRevision:first.configurationRevision,expectedServiceId:first.id};
        await registry.upsert("ops-example", { ...entry, name: "Newer configuration" }, "first",baseline);
        await expect(registry.upsert("ops-example", { ...entry, enabled: false }, "stale-editor",baseline)).rejects.toMatchObject({status:409});
        expect(await registry.getByKey("ops-example")).toMatchObject({ name: "Newer configuration", enabled: true });
    });

    it("observations do not advance configuration revisions, no-op saves retain them and conditional writes preserve fresh observations",async()=>{
        const first=await registry.upsert('ops-example',entry,'fixture',{expectedRevision:0});
        const repository=connection.getRepository(ServiceRegistryEntity);
        const checked=new Date();await repository.update({key:first.key},{manifestFetchedAt:checked,installStatus:'installed'});
        const baseline={expectedRevision:first.configurationRevision,expectedServiceId:first.id};
        const unchanged=await registry.upsert(first.key,entry,'fixture',baseline);
        expect(unchanged.configurationRevision).toBe(first.configurationRevision);
        const changed=await registry.upsert(first.key,{...entry,name:'Changed'},'fixture',baseline);
        expect(changed.configurationRevision).toBe(first.configurationRevision+1);
        const row=await repository.findOneOrFail({key:first.key});expect(row.manifestFetchedAt).toEqual(checked);expect(row.installStatus).toBe('installed');
    });

    it("a deleted-and-recreated key cannot accept a previous incarnation's editor even with the same revision number",async()=>{
        const first=await registry.upsert('ops-example',entry,'fixture',{expectedRevision:0});
        const baseline={expectedRevision:first.configurationRevision,expectedServiceId:first.id};
        await registry.remove(first.key,'fixture',baseline);
        const replacement=await registry.upsert(first.key,entry,'fixture',{expectedRevision:0});
        expect(replacement.id).not.toBe(first.id);expect(replacement.configurationRevision).toBe(first.configurationRevision);
        await expect(registry.upsert(first.key,{...entry,name:'Old editor'},'fixture',baseline)).rejects.toMatchObject({status:409});
        await expect(registry.remove(first.key,'fixture',baseline)).rejects.toMatchObject({status:409});
    });

    it("Gateway impact follows explicit owner/targets; an independent same-URL entry remains available", async () => {
        const created=await registry.upsert("ops-owner", { ...entry, scope: "ops-pages", entryType: "zone", pathPrefix: "/ops-pages" }, "fixture",{expectedRevision:0});
        await registry.upsert("ops-managed", { ...entry, scope: "ops-management", entryType: "embed", gatewayTargets: { admin: { serviceKey: "ops-owner" } } }, "fixture",{expectedRevision:0});
        await registry.upsert("ops-independent", { ...entry, scope: "ops-separate", entryType: "embed" }, "fixture",{expectedRevision:0});
        expect((await registry.resolveGatewayTarget("ops-management", "admin"))?.serviceKey).toBe("ops-owner");
        const owner = await registry.getByKey("ops-owner");
        await registry.upsert("ops-owner", { ...owner, enabled: false }, "fixture",{expectedRevision:created.configurationRevision,expectedServiceId:created.id});
        expect(await registry.resolveGatewayTarget("ops-pages", "page")).toBeNull();
        expect(await registry.resolveGatewayTarget("ops-management", "admin")).toBeNull();
        expect((await registry.resolveGatewayTarget("ops-separate", "admin"))?.serviceKey).toBe("ops-independent");
    });
});

it("a delayed older health response cannot overwrite the newer result", async () => {
    const original = global.fetch;
    let completeOld: (value: any) => void;
    const waiting = new Promise<any>(resolve => { completeOld = resolve; });
    global.fetch = jest.fn().mockReturnValueOnce(waiting).mockResolvedValueOnce({ ok: false, status: 503 });
    try {
        const probe = new ServiceProbeService({ list: async () => [{ key: "ops-example", name: "Example", baseUrl: "http://fixture.test", enabled: true }] } as any);
        const older = probe.probeAll();
        await new Promise(resolve => setImmediate(resolve));
        await probe.probeAll();
        expect(probe.getStatus()[0].ok).toBe(false);
        completeOld({ ok: true }); await older;
        expect(probe.getStatus()[0].ok).toBe(false);
    } finally { global.fetch = original; }
});
