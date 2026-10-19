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
import { FederationApplicationEntity, FederationModuleEntity } from "../../federation/federation.entity";

const migrationPath = join(__dirname, "../../../migrations");
const migrations = readdirSync(migrationPath).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort()
    .flatMap(name => Object.values(require(join(migrationPath, name)))) as any[];

describe("application operations on isolated migrated SQLite", () => {
    let connection: Connection, registry: ServiceRegistryService;
    const entry = { name: "Original", baseUrl: "http://127.0.0.1:8186", healthPath: "/health", enabled: true };
    beforeEach(async () => {
        connection = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [ServiceRegistryEntity,ServiceManifestHistoryEntity,FederationApplicationEntity,FederationModuleEntity], migrations, synchronize: false });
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
        const modules = connection.getRepository(FederationModuleEntity);
        await modules.save([
            { key: "mf-shell", rowRevision: 1, name: "Shell", target: "browser", entry: "https://mf.example/shell.json", expose: "./sdk", enabled: true },
            { key: "mf-i18n", rowRevision: 1, name: "I18n", target: "browser", entry: "https://mf.example/i18n.json", expose: "./sdk", enabled: false },
        ]);
        await connection.getRepository(FederationApplicationEntity).save({
            appId: "ops-app",
            rowRevision: 1,
            config: {
                name: "Ops App",
                enabled: true,
                ownerServiceKey: "ops-owner",
                browser: { shell: "mf-shell", bindings: { "i18n.messages": "mf-i18n", "storage.read": "mf-gone" } },
                node: null,
            },
            entryServiceKeys: ["ops-entry", "ops-gone"],
        });
        const owner = await registry.upsert(
            "ops-owner",
            { ...entry, scope: "ops-pages", entryType: "zone", pathPrefix: "/ops-pages" },
            "fixture",
            { expectedRevision: 0 },
        );
        await registry.upsert("ops-entry", { ...entry, name: "Managed entry", enabled: false }, "fixture", { expectedRevision: 0 });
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
            connection.getRepository(FederationApplicationEntity),
            modules,
            registry,
            probe as any,
            manifests,
        );

        const view = await operations.operations("ops-app");
        expect(view.ownerServiceKey).toBe("ops-owner");
        expect(view.entryServiceKeys).toEqual(["ops-entry", "ops-gone", "ops-owner"]);
        expect(view.services.map((service: any) => service.key)).toEqual(["ops-entry", "ops-gone", "ops-owner"]);
        expect(view.services.some((service: any) => service.key === "ops-independent")).toBe(false);

        const [managed, dangling, owned] = view.services;
        expect(managed).toMatchObject({ relation: "entry", configuration: "disabled", loading: "unobserved" });
        expect(managed.health).toEqual({ state: "disabled" });
        expect(managed.install).toMatchObject({ state: "failed", error: "boom" });
        expect(dangling).toEqual({ key: "ops-gone", relation: "entry", configuration: "missing" });
        expect(owned).toMatchObject({ relation: "owner", configuration: "ready", loading: "unobserved" });
        expect(owned.health).toMatchObject({ state: "ok", checkedAt: "2026-10-19T00:00:00.000Z" });
        expect(owned.manifest).toMatchObject({ state: "applied" });
        expect(owned.gateway).toEqual([
            { plane: "page", configured: true, targetServiceKey: "ops-owner" },
            { plane: "publicApi", configured: true, targetServiceKey: "ops-owner" },
            { plane: "admin", configured: true, targetServiceKey: "ops-owner" },
            { plane: "internal", configured: true, targetServiceKey: "ops-owner" },
        ]);
        expect(owned.configurationRevision).toBe(owner.configurationRevision);

        expect(view.mf.browser.loading).toBe("unobserved");
        expect(view.mf.browser.modules).toEqual([
            { key: "mf-gone", missing: true },
            { key: "mf-i18n", enabled: false, target: "browser", rowRevision: 1 },
            { key: "mf-shell", enabled: true, target: "browser", rowRevision: 1 },
        ]);
        expect(view.mf.node).toBeNull();

        await expect(operations.operations("unknown-app")).rejects.toMatchObject({ status: 404 });
    });

    it("diagnoses only registered related targets with staged bounded results and safe next steps", async () => {
        await connection.getRepository(FederationApplicationEntity).save({
            appId: "ops-app",
            rowRevision: 1,
            config: {
                name: "Ops App",
                enabled: true,
                ownerServiceKey: "ops-owner",
                browser: { shell: "mf-shell", bindings: {} },
                node: null,
            },
            entryServiceKeys: ["ops-failing", "ops-disabled", "ops-gone"],
        });
        await registry.upsert("ops-owner", { ...entry, name: "Owner" }, "fixture", { expectedRevision: 0 });
        await registry.upsert("ops-failing", { ...entry, name: "Failing", baseUrl: "http://127.0.0.1:8187" }, "fixture", { expectedRevision: 0 });
        await registry.upsert("ops-disabled", { ...entry, name: "Disabled", enabled: false }, "fixture", { expectedRevision: 0 });

        const manifests = new ServiceManifestService(
            connection.getRepository(ServiceRegistryEntity),
            connection.getRepository(ServiceManifestHistoryEntity),
            {} as any,
            registry,
        );
        const probe = new ServiceProbeService(registry);
        const operations = new ApplicationOperationsService(
            connection.getRepository(FederationApplicationEntity),
            connection.getRepository(FederationModuleEntity),
            registry,
            probe,
            manifests,
        );

        const original = global.fetch;
        const requested: string[] = [];
        global.fetch = jest.fn().mockImplementation(async (url: any) => {
            const href = String(url);
            requested.push(href);
            if (href.includes("8187")) return { ok: false, status: 503 };
            if (href.endsWith("/health")) return { ok: true, status: 200 };
            if (href.includes("/.well-known/")) {
                return new Response(JSON.stringify({ manifestVersion: 1, name: "Owner", permissions: {} }), { status: 200 });
            }
            return { ok: false, status: 404 };
        }) as any;
        try {
            const before = await connection.getRepository(ServiceRegistryEntity).find({ order: { key: "ASC" } });
            const report = await operations.diagnose("ops-app");
            expect(await connection.getRepository(ServiceRegistryEntity).find({ order: { key: "ASC" } })).toEqual(before);
            expect(await connection.getRepository(ServiceManifestHistoryEntity).count()).toBe(0);
            expect(report.budgetMs).toBe(15000);
            const byKey = new Map(report.services.map((service: any) => [service.key, service]));
            expect([...byKey.keys()].sort()).toEqual(["ops-disabled", "ops-failing", "ops-gone", "ops-owner"]);

            expect(byKey.get("ops-owner").stages.health).toMatchObject({ state: "ok" });
            expect(byKey.get("ops-owner").stages.manifest).toMatchObject({ state: "ok" });
            const failing = byKey.get("ops-failing");
            expect(failing.stages.health).toMatchObject({ state: "failing", error: "health HTTP 503" });
            expect(failing.stages.health.next).toContain("healthPath");
            expect(byKey.get("ops-disabled")).toMatchObject({ state: "skipped", reason: "disabled" });
            expect(byKey.get("ops-gone")).toMatchObject({ configuration: "missing" });

            // 诊断不允许触碰任意 URL:请求只发往目录登记的 8186/8187 两个目标
            expect(requested.length).toBeGreaterThan(0);
            expect(requested.every((href) => href.includes("127.0.0.1:818"))).toBe(true);
            // 即时检查不回写探测面板,面板仍由节拍代次保护唯一写入
            expect(probe.getStatus()).toEqual([]);
        } finally {
            global.fetch = original;
        }
        await expect(operations.diagnose("unknown-app")).rejects.toMatchObject({ status: 404 });
    });

    it("previews single-entry impact with direct references only and a CAS baseline that goes stale on edit", async () => {
        await connection.getRepository(FederationApplicationEntity).save({
            appId: "ops-app",
            rowRevision: 1,
            config: {
                name: "Ops App",
                enabled: true,
                ownerServiceKey: "ops-owner",
                browser: { shell: "mf-shell", bindings: {} },
                node: null,
            },
            entryServiceKeys: ["ops-target"],
        });
        const created = await registry.upsert("ops-target", { ...entry, name: "Target" }, "fixture", { expectedRevision: 0 });
        await registry.upsert(
            "ops-owner",
            { ...entry, name: "Owner", scope: "ops-pages", gatewayTargets: { page: { serviceKey: "ops-target" } } },
            "fixture",
            { expectedRevision: 0 },
        );
        await registry.upsert("ops-unrelated", { ...entry, name: "Unrelated" }, "fixture", { expectedRevision: 0 });

        const operations = new ApplicationOperationsService(
            connection.getRepository(FederationApplicationEntity),
            connection.getRepository(FederationModuleEntity),
            registry,
            { getStatus: () => [] } as any,
            new ServiceManifestService(
                connection.getRepository(ServiceRegistryEntity),
                connection.getRepository(ServiceManifestHistoryEntity),
                {} as any,
                registry,
            ),
        );

        const impact = await operations.serviceImpact("ops-target");
        expect(impact.service).toMatchObject({
            key: "ops-target",
            serviceId: created.id,
            configurationRevision: created.configurationRevision,
        });
        // 只列直接引用:显式关联的应用与 gatewayTargets 指向它的服务
        expect(impact.referencedBy.applications).toEqual([
            { appId: "ops-app", name: "Ops App", enabled: true, relation: "entry" },
        ]);
        expect(impact.referencedBy.gatewayReferences).toEqual([
            { key: "ops-owner", name: "Owner", planes: ["page"] },
        ]);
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
        connection.getRepository(FederationApplicationEntity),
        connection.getRepository(FederationModuleEntity),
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
        const keys = Array.from({ length: 12 }, (_, index) => "deadline-" + index);
        for (const key of keys) await registry.upsert(key, { ...entry, baseUrl }, "fixture", { expectedRevision: 0 });
        await connection.getRepository(FederationApplicationEntity).save({
            appId: "deadline-app", rowRevision: 1, entryServiceKeys: keys.slice(1),
            config: { name: "Deadline", enabled: true, ownerServiceKey: keys[0], browser: { shell: "unobserved", bindings: {} }, node: null },
        });
        const nativeTimeout = global.setTimeout;
        // Only compress the application's total deadline; individual 3s HTTP timeouts remain real.
        const clock = jest.spyOn(global, "setTimeout").mockImplementation(((handler, delay, ...args) =>
            nativeTimeout(handler, delay === 15000 ? 150 : delay, ...args)) as any);
        const started = Date.now();
        try {
            const report = await createDiagnostics().diagnose("deadline-app");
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
            (server as any).closeAllConnections();
            await new Promise<void>(resolve => server.close(() => resolve()));
        }
    });

    it("does not follow a replacement target or show a stale success after configuration changes during health checking", async () => {
        const created = await registry.upsert("changing-owner", entry, "fixture", { expectedRevision: 0 });
        await connection.getRepository(FederationApplicationEntity).save({
            appId: "changing-app", rowRevision: 1, entryServiceKeys: null,
            config: { name: "Changing", enabled: true, ownerServiceKey: created.key, browser: { shell: "unobserved", bindings: {} }, node: null },
        });
        const original = global.fetch;
        let complete: (response: Response) => void;
        global.fetch = jest.fn().mockReturnValue(new Promise<Response>(resolve => { complete = resolve; }));
        try {
            const checking = createDiagnostics().diagnose("changing-app");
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
