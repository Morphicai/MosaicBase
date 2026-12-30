import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { createServer } from "http";
import { Connection, createConnection } from "typeorm";
import { ServiceRegistryEntity } from "../service-registry.entity";
import { ServiceRegistryService } from "../service-registry.service";
import { ServiceProbeService } from "../service-probe.service";
import { ServiceManifestService } from "../manifest/service-manifest.service";
import { ServiceManifestHistoryEntity } from "../service-manifest-history.entity";
import { ApplicationOperationsService } from "../application-operations.service";

const migrationPath = join(__dirname, "../../../migrations");
const migrations = readdirSync(migrationPath).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort()
    .flatMap(name => Object.values(require(join(migrationPath, name)))) as any[];

describe("application operations on isolated migrated SQLite", () => {
    let connection: Connection, registry: ServiceRegistryService;
    const entry = { name: "Original", baseUrl: "http://127.0.0.1:8186", healthPath: "/health", enabled: true };
    beforeEach(async () => {
        connection = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [ServiceRegistryEntity,ServiceManifestHistoryEntity], migrations, synchronize: false });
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
        const created=await registry.upsert("ops-owner", { ...entry, scope: "ops-pages", entryType: "zone", pathPattern: "/ops-pages" }, "fixture",{expectedRevision:0});
        await registry.upsert("ops-managed", { ...entry, scope: "ops-management", entryType: "embed", gatewayTargets: { admin: { serviceKey: "ops-owner" } } }, "fixture",{expectedRevision:0});
        await registry.upsert("ops-independent", { ...entry, scope: "ops-separate", entryType: "embed" }, "fixture",{expectedRevision:0});
        expect((await registry.resolveGatewayTarget("ops-management", "admin"))?.serviceKey).toBe("ops-owner");
        const owner = await registry.getByKey("ops-owner");
        await registry.upsert("ops-owner", { ...owner, enabled: false }, "fixture",{expectedRevision:created.configurationRevision,expectedServiceId:created.id});
        expect(await registry.resolveGatewayTarget("ops-pages", "page")).toBeNull();
        expect(await registry.resolveGatewayTarget("ops-management", "admin")).toBeNull();
        expect((await registry.resolveGatewayTarget("ops-separate", "admin"))?.serviceKey).toBe("ops-independent");
    });

    it("diagnoses the service behind a public page and clears stale page-entry failures", async () => {
        const owner = await registry.upsert("ops-owner", entry, "fixture", { expectedRevision: 0 });
        const route = {
            name: "Shop", baseUrl: entry.baseUrl, entryType: "zone" as const, pathPattern: "/shop/*", healthPath: "/health",
            gatewayTargets: { page: { serviceKey: owner.key, basePath: "/storefront" } },
        };
        const page = await registry.upsert("ops-shop", route, "fixture", { expectedRevision: 0 });
        const repository = connection.getRepository(ServiceRegistryEntity);
        await repository.update({ id: page.id }, {
            manifestError: "HTTP 404", manifestFailedAt: new Date(),
            manifest: { permissions: { sample: { actions: { read: {} } } } },
            manifestPending: { name: "Outdated page entry", entryType: "embed" },
        });
        const probe = new ServiceProbeService(registry);
        const manifests = new ServiceManifestService(repository, connection.getRepository(ServiceManifestHistoryEntity), {} as any, registry);
        const operations = new ApplicationOperationsService(registry, probe, manifests);
        const original = global.fetch;
        const fetch = jest.fn(async (url: string) => url.endsWith("/health")
            ? new Response(null, { status: 204 })
            : new Response(null, { status: 404 }));
        global.fetch = fetch as typeof global.fetch;
        try {
            expect(await registry.matchZonePage("/shop/orders/123")).toMatchObject({
                serviceKey: owner.key, basePath: "/storefront", rest: "/orders/123",
            });
            expect((await manifests.listStatus()).find(row => row.key === page.key)).toMatchObject({ probed: false, error: null, hasManifest: false, pending: false, resources: [] });
            await probe.probeAll();
            expect(probe.getStatus()).toEqual(expect.arrayContaining([expect.objectContaining({ key: owner.key, ok: true })]));
            expect(probe.getStatus().some(row => row.key === page.key)).toBe(false);
            await manifests.fetchAll();
            expect(await registry.getRawByKey(page.key)).toMatchObject({
                manifestError: null, manifestFailedAt: null, configurationRevision: page.configurationRevision,
            });
            fetch.mockClear();
            expect((await operations.diagnose(owner.key)).services).toEqual(expect.arrayContaining([
                expect.objectContaining({ key: page.key, state: "skipped", reason: "page_entry", pageTargetServiceKey: owner.key }),
            ]));
            expect(fetch).toHaveBeenCalledTimes(2);
            await registry.upsert(page.key, { ...route, enabled: false }, "fixture",
                { expectedServiceId: page.id, expectedRevision: page.configurationRevision });
            expect(await registry.matchZonePage("/shop")).toBe("disabled");
            expect(await registry.getByKey(owner.key)).toMatchObject({ enabled: true });
        } finally {
            global.fetch = original;
        }
    });

    it('a late manifest cannot overwrite a newer successful observation',async()=>{
        await registry.upsert('ops-example',entry,'fixture',{expectedRevision:0});
        const row=await registry.getRawByKey('ops-example');
        const manifests=new ServiceManifestService(connection.getRepository(ServiceRegistryEntity),connection.getRepository(ServiceManifestHistoryEntity),{} as any,registry);
        const original=global.fetch;let finish:(response:Response)=>void;
        global.fetch=jest.fn().mockReturnValueOnce(new Promise<Response>(resolve=>{finish=resolve;})).mockResolvedValueOnce(new Response(JSON.stringify({manifestVersion:1,name:'Newer',permissions:{}}),{status:200}));
        try{
            const old=manifests.fetchOne({...row});await new Promise(resolve=>setImmediate(resolve));
            expect((await manifests.fetchOne({...row})).kind).toBe('applied');
            finish(new Response(JSON.stringify({manifestVersion:1,name:'Older',permissions:{}}),{status:200}));
            expect((await old).kind).toBe('failed');
            expect((await registry.getRawByKey('ops-example')).manifest.name).toBe('Newer');
        }finally{global.fetch=original;}
    });

    it('a manifest captured before a directory edit cannot replace that configuration',async()=>{
        const created=await registry.upsert('ops-example',entry,'fixture',{expectedRevision:0});
        const row=await registry.getRawByKey(created.key);
        const manifests=new ServiceManifestService(connection.getRepository(ServiceRegistryEntity),connection.getRepository(ServiceManifestHistoryEntity),{} as any,registry);
        const original=global.fetch;let finish:(response:Response)=>void;
        global.fetch=jest.fn().mockReturnValue(new Promise<Response>(resolve=>{finish=resolve;}));
        try{
            const fetch=manifests.fetchOne(row);await new Promise(resolve=>setImmediate(resolve));
            await registry.upsert(created.key,{...entry,name:'Current edit'},'fixture',{expectedServiceId:created.id,expectedRevision:created.configurationRevision});
            finish(new Response(JSON.stringify({manifestVersion:1,name:'Old declaration',permissions:{}}),{status:200}));
            expect((await fetch).kind).toBe('failed');
            const stored=await registry.getRawByKey(created.key);expect(stored.name).toBe('Current edit');expect(stored.manifest).toBeNull();
        }finally{global.fetch=original;}
    });

    it("approval binds the pending fingerprint and captured row, while observation timestamps do not conflict", async () => {
        const created = await registry.upsert("ops-example", entry, "fixture", { expectedRevision: 0 });
        const repository = connection.getRepository(ServiceRegistryEntity);
        const manifests = new ServiceManifestService(repository, connection.getRepository(ServiceManifestHistoryEntity), {} as any, registry);
        const baseline = { expectedServiceId: created.id, expectedRevision: created.configurationRevision };
        const firstFingerprint = "a".repeat(64), newerFingerprint = "b".repeat(64);
        await repository.update({ key: created.key }, { manifestPending: { name: "Candidate one", permissions: {} }, manifestPendingFingerprint: firstFingerprint });
        // New pending content is observation data: it changes the approval identity, not the active configuration revision.
        await repository.update({ key: created.key }, { manifestPending: { name: "Candidate two", permissions: {} }, manifestPendingFingerprint: newerFingerprint, manifestFetchedAt: new Date() });
        await expect(manifests.approvePending(created.key, { ...baseline, expectedFingerprint: firstFingerprint })).rejects.toMatchObject({ status: 409 });
        await expect(manifests.rejectPending(created.key, { ...baseline, expectedFingerprint: firstFingerprint })).rejects.toMatchObject({ status: 409 });
        expect((await repository.findOneOrFail({ key: created.key })).manifestPendingFingerprint).toBe(newerFingerprint);
        await manifests.approvePending(created.key, { ...baseline, expectedFingerprint: newerFingerprint });
        const approved = await repository.findOneOrFail({ key: created.key });
        expect(approved.manifest).toMatchObject({ name: "Candidate two" });
        expect(approved.configurationRevision).toBe(baseline.expectedRevision + 1);
        expect(approved.manifestPending).toBeNull();
        await expect(manifests.approvePending(created.key, { ...baseline, expectedFingerprint: newerFingerprint })).rejects.toMatchObject({ status: 409 });
    });

    it("aggregates an application's explicit relations with per-dimension facts and never claims observed loading", async () => {
        const owner = await registry.upsert(
            "ops-owner",
            { ...entry, scope: "ops-pages", entryType: "zone", pathPattern: "/ops-pages" },
            "fixture",
            { expectedRevision: 0 },
        );
        await registry.upsert("ops-entry", { ...entry, name: "Managed entry", enabled: false, scope: "ops-entry", gatewayTargets: { internal: { serviceKey: "ops-owner" } } }, "fixture", { expectedRevision: 0 });
        // 同 baseUrl 但没有任何显式关系:不能按 URL 被归并进这个应用
        await registry.upsert("ops-independent", { ...entry, name: "Unrelated" }, "fixture", { expectedRevision: 0 });
        const repository = connection.getRepository(ServiceRegistryEntity);
        await repository.update({ key: "ops-owner" }, { manifest: { permissions: {} } as any, manifestFetchedAt: new Date() });
        await repository.update({ key: "ops-entry" }, { installStatus: "failed", installError: "boom" });

        const manifests = new ServiceManifestService(
            connection.getRepository(ServiceRegistryEntity),
            connection.getRepository(ServiceManifestHistoryEntity),
            {} as any,
            registry,
        );
        const probe = {
            getStatus: () => [
                { key: "ops-owner", name: "Original", baseUrl: entry.baseUrl, ok: true, latencyMs: 12, checkedAt: "2026-10-19T00:00:00.000Z" },
            ],
        };
        const operations = new ApplicationOperationsService(

            registry,
            probe as any,
            manifests,
        );

        const view = await operations.operations("ops-owner");
        expect(view.ownerServiceKey).toBe("ops-owner");
        expect(view.entryServiceKeys).toEqual(["ops-entry", "ops-owner"]);
        expect(view.services.map((service: any) => service.key)).toEqual(["ops-entry", "ops-owner"]);
        expect(view.services.some((service: any) => service.key === "ops-independent")).toBe(false);

        const [managed, owned] = view.services;
        expect(managed).toMatchObject({ relation: "entry", configuration: "disabled", loading: "unobserved" });
        expect(managed.health).toEqual({ state: "disabled" });
        expect(managed.install).toMatchObject({ state: "failed", error: "boom" });
        expect(owned).toMatchObject({ relation: "owner", configuration: "ready", loading: "unobserved" });
        expect(owned.health).toMatchObject({ state: "ok", checkedAt: "2026-10-19T00:00:00.000Z" });
        expect(owned.manifest).toMatchObject({ state: "applied" });
        expect(owned.gateway).toEqual([
            { plane: "page", routed: true, targetServiceKey: "ops-owner" },
            { plane: "publicApi", routed: true, targetServiceKey: "ops-owner" },
            { plane: "admin", routed: true, targetServiceKey: "ops-owner" },
            { plane: "internal", routed: true, targetServiceKey: "ops-owner" },
        ]);
        expect(owned.configurationRevision).toBe(owner.configurationRevision);

        expect(view.capabilities).toEqual({ declared: null, loading: "unobserved" });

        await expect(operations.operations("unknown-app")).rejects.toMatchObject({ status: 404 });
    });

    it("diagnoses only registered related targets with staged bounded results and safe next steps", async () => {
        await registry.upsert("ops-owner", { ...entry, name: "Owner" }, "fixture", { expectedRevision: 0 });
        await registry.upsert("ops-failing", { ...entry, name: "Failing", healthPath: "/failing-health", scope: "ops-failing", gatewayTargets: { internal: { serviceKey: "ops-owner" } } }, "fixture", { expectedRevision: 0 });
        await registry.upsert("ops-disabled", { ...entry, name: "Disabled", enabled: false, scope: "ops-disabled", gatewayTargets: { internal: { serviceKey: "ops-owner" } } }, "fixture", { expectedRevision: 0 });

        const manifests = new ServiceManifestService(
            connection.getRepository(ServiceRegistryEntity),
            connection.getRepository(ServiceManifestHistoryEntity),
            {} as any,
            registry,
        );
        const probe = new ServiceProbeService(registry);
        const operations = new ApplicationOperationsService(


            registry,
            probe,
            manifests,
        );

        const original = global.fetch;
        const requested: string[] = [];
        global.fetch = jest.fn().mockImplementation(async (url: any) => {
            const href = String(url);
            requested.push(href);
            if (href.endsWith("/failing-health")) return { ok: false, status: 503 };
            if (href.endsWith("/health")) return { ok: true, status: 200 };
            if (href.includes("/.well-known/")) {
                return new Response(JSON.stringify({ manifestVersion: 1, name: "Owner", permissions: {} }), { status: 200 });
            }
            return { ok: false, status: 404 };
        }) as any;
        try {
            const before = await connection.getRepository(ServiceRegistryEntity).find({ order: { key: "ASC" } });
            const report = await operations.diagnose("ops-owner");
            expect(await connection.getRepository(ServiceRegistryEntity).find({ order: { key: "ASC" } })).toEqual(before);
            expect(await connection.getRepository(ServiceManifestHistoryEntity).count()).toBe(0);
            expect(report.budgetMs).toBe(15000);
            const byKey = new Map(report.services.map((service: any) => [service.key, service]));
            expect([...byKey.keys()].sort()).toEqual(["ops-disabled", "ops-failing", "ops-owner"]);

            expect(byKey.get("ops-owner").stages.health).toMatchObject({ state: "ok" });
            expect(byKey.get("ops-owner").stages.manifest).toMatchObject({ state: "ok" });
            const failing = byKey.get("ops-failing");
            expect(failing.stages.health).toMatchObject({ state: "failing", error: "health HTTP 503" });
            expect(failing.stages.health.next).toContain("healthPath");
            expect(byKey.get("ops-disabled")).toMatchObject({ state: "skipped", reason: "disabled" });

            // Scoped entries use the Internal Plane; the unscoped owner uses its registered origin.
            expect(requested.map(href => new URL(href).pathname).sort()).toEqual([
                "/.well-known/mosaic-manifest",
                "/health",
                "/internal/ops-failing/.well-known/mosaic-manifest",
                "/internal/ops-failing/failing-health",
            ]);
            expect(requested.filter(href => !new URL(href).pathname.startsWith("/internal/")).every(href => new URL(href).origin === entry.baseUrl)).toBe(true);
            // 即时检查不回写探测面板,面板仍由节拍代次保护唯一写入
            expect(probe.getStatus()).toEqual([]);
        } finally {
            global.fetch = original;
        }
        await expect(operations.diagnose("unknown-app")).rejects.toMatchObject({ status: 404 });
    });

    it("previews single-entry impact with direct references only and a CAS baseline that goes stale on edit", async () => {
        const created = await registry.upsert("ops-target", { ...entry, name: "Target" }, "fixture", { expectedRevision: 0 });
        await registry.upsert(
            "ops-owner",
            { ...entry, name: "Owner", scope: "ops-pages", gatewayTargets: { page: { serviceKey: "ops-target" } } },
            "fixture",
            { expectedRevision: 0 },
        );
        await registry.upsert("ops-unrelated", { ...entry, name: "Unrelated" }, "fixture", { expectedRevision: 0 });

        const operations = new ApplicationOperationsService(


            registry,
            { getStatus: () => [] } as any,
            new ServiceManifestService(
                connection.getRepository(ServiceRegistryEntity),
                connection.getRepository(ServiceManifestHistoryEntity),
                {} as any,
                registry,
            ),
        );

        const child = await registry.upsert("ops-child", { ...entry, name: "Declared child" }, "fixture", { expectedRevision: 0 });
        await connection.getRepository(ServiceRegistryEntity).update(child.id, { declarationOwnerId: created.id });
        await registry.upsert("ops-dependent", {
            ...entry, name: "Dependent", parentKey: "ops-child",
            gatewayTargets: { internal: { serviceKey: "ops-child" } },
        }, "fixture", { expectedRevision: 0 });

        const impact = await operations.serviceImpact("ops-target");
        expect(impact.service).toMatchObject({
            key: "ops-target",
            serviceId: created.id,
            configurationRevision: created.configurationRevision,
        });
        // 只列直接引用:显式关联的应用与 gatewayTargets 指向它的服务
        expect(impact.referencedBy.applications).toEqual([
            { appId: "ops-target", name: "Target", enabled: true, relation: "owner" },
        ]);
        expect(impact.ownedEntries).toEqual(["ops-child"]);
        expect(impact.referencedBy.gatewayReferences).toEqual(expect.arrayContaining([
            { key: "ops-owner", name: "Owner", planes: ["page"] },
            { key: "ops-dependent", name: "Dependent", planes: ["internal"] },
        ]));
        expect(impact.referencedBy.gatewayReferences).toHaveLength(2);
        expect(impact.referencedBy.directoryReferences).toEqual([{ key: "ops-dependent", parentKey: "ops-child" }]);
        expect(impact.checkedAt).toBeTruthy();

        // 预览基线之后的真实配置修改使确认按 409 拒绝,且不覆盖新编辑
        const baseline = { expectedRevision: impact.service.configurationRevision, expectedServiceId: impact.service.serviceId };
        const target = await registry.getByKey("ops-target");
        await registry.upsert("ops-target", { ...target, name: "Newer edit" }, "other-editor", baseline);
        await expect(
            registry.upsert("ops-target", { ...target, enabled: false }, "stale-editor", baseline),
        ).rejects.toMatchObject({ status: 409 });
        expect(await registry.getByKey("ops-target")).toMatchObject({ name: "Newer edit", enabled: true });

        await expect(operations.serviceImpact("unknown-service")).rejects.toMatchObject({ status: 404 });
    });

    const createDiagnostics = () => new ApplicationOperationsService(


        registry,
        new ServiceProbeService(registry),
        new ServiceManifestService(connection.getRepository(ServiceRegistryEntity), connection.getRepository(ServiceManifestHistoryEntity), {} as any, registry),
    );

    it("cancels in-flight HTTP health checks at the total deadline and reports all queued relations", async () => {
        let active = 0, maximum = 0, requests = 0;
        const server = createServer((_request, response) => {
            active++; requests++; maximum = Math.max(maximum, active);
            const timer = setTimeout(() => response.end("delayed"), 3000);
            response.on("close", () => { clearTimeout(timer); active--; });
        });
        await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
        const baseUrl = "http://127.0.0.1:" + (server.address() as { port: number }).port;
        const gateway = process.env.GATEWAY_PUBLIC_ORIGIN;
        process.env.GATEWAY_PUBLIC_ORIGIN = baseUrl;
        const keys = Array.from({ length: 12 }, (_, index) => "deadline-" + index);
        for (const key of keys) await registry.upsert(key, { ...entry, baseUrl, ...(key !== keys[0] ? { scope: key, gatewayTargets: { internal: { serviceKey: keys[0] } } } : {}) }, "fixture", { expectedRevision: 0 });
        const nativeTimeout = global.setTimeout;
        // Only compress the application's total deadline; individual 3s HTTP timeouts remain real.
        const clock = jest.spyOn(global, "setTimeout").mockImplementation(((handler, delay, ...args) =>
            nativeTimeout(handler, delay === 15000 ? 300 : delay, ...args)) as any);
        const started = Date.now();
        try {
            const report = await createDiagnostics().diagnose(keys[0]);
            expect(Date.now() - started).toBeLessThan(1500);
            expect(report.services.map(service => service.key)).toEqual([...keys].sort());
            expect(report.services.filter(service => service.state === "skipped").length).toBeGreaterThan(0);
            expect(report.services.filter(service => service.state === "timed-out").length).toBeGreaterThan(0);
            expect(requests).toBeGreaterThan(0);
            expect(maximum).toBeLessThanOrEqual(3);
            expect(requests).toBeLessThanOrEqual(3);
            expect(await connection.getRepository(ServiceManifestHistoryEntity).count()).toBe(0);
        } finally {
            clock.mockRestore();
            if (gateway === undefined) delete process.env.GATEWAY_PUBLIC_ORIGIN;
            else process.env.GATEWAY_PUBLIC_ORIGIN = gateway;
            (server as any).closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
    });

    it("does not follow a replacement target or show a stale success after configuration changes during health checking", async () => {
        const created = await registry.upsert("changing-owner", entry, "fixture", { expectedRevision: 0 });
        const original = global.fetch;
        let complete: (response: Response) => void;
        global.fetch = jest.fn().mockReturnValue(new Promise<Response>(resolve => { complete = resolve; }));
        try {
            const checking = createDiagnostics().diagnose(created.key);
            while (!(global.fetch as jest.Mock).mock.calls.length) await new Promise(resolve => setImmediate(resolve));
            const current = await registry.upsert(created.key, { ...entry, baseUrl: "http://replacement.invalid" }, "another-editor", { expectedServiceId: created.id, expectedRevision: created.configurationRevision });
            complete(new Response("healthy", { status: 200 }));
            const report = await checking;
            expect(report.services).toEqual([expect.objectContaining({ key: created.key, state: "superseded", reason: "configuration_changed" })]);
            expect(global.fetch).toHaveBeenCalledTimes(1);
            const stored = await registry.getRawByKey(created.key);
            expect(stored.configurationRevision).toBe(current.configurationRevision);
            expect(stored.manifest).toBeNull();
        } finally { global.fetch = original; }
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
