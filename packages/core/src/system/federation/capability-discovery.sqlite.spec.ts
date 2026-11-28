import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createConnection } from "typeorm";
import { ApplicationDeclarationEntity } from "../service-ops/manifest/application-declaration.entity";
import { ApplicationDiscoveryService } from "../service-ops/manifest/application-discovery.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { ServiceRegistryService } from "../service-ops/service-registry.service";
import { CapabilityArtifacts, verifyBundle } from "./capability-artifacts";
import { MfNamespace, reserveMfNamespace } from "./capability-discovery.entity";
import { CapabilityDiscoveryService } from "./capability-discovery.service";
import { CapabilityIdentity } from "./capability-identity.service";
import { MF_ENTITIES, MfHead, MfRelease } from "./capability-registry.entity";
import { expectedContainer } from "./capability-registry.contract";
import { CapabilityRegistry } from "./capability-registry.service";
import { PublicApplicationController } from "./public-application.controller";

it("imports real Notes artifacts without credentials; independently gates access, activation and public description", async () => {
    const names = ["MOSAIC_MF_EXTENSIONS", "MOSAIC_MF_NODE_EXTENSIONS"];
    const previous = names.map(name => process.env[name]);
    for (const name of names) process.env[name] = "true";
    const dir = await mkdtemp(join(tmpdir(), "mosaic-discovery-"));
    const db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:",
        entities: [...MF_ENTITIES, MfNamespace, ApplicationDeclarationEntity, ServiceRegistryEntity], synchronize: true });
    const repo = db.getRepository(MfRelease);
    await db.getRepository(MfHead).insert({ id: 1, revision: 0 });
    const registry = new CapabilityRegistry(db, Object.assign(new CapabilityArtifacts(), { root: join(dir, "assets") }));
    const directory = new ServiceRegistryService(db.getRepository(ServiceRegistryEntity), {} as any);
    const applications = new ApplicationDiscoveryService(db.getRepository(ApplicationDeclarationEntity), directory);
    const mfs = new CapabilityDiscoveryService(db, registry), identities = new CapabilityIdentity(db);
    const publicApp = new PublicApplicationController(db, registry);
    const root = resolve(__dirname, "../../../../..");
    const reference = "/.well-known/mosaic-mf/sdk/1.0.0/mf-release.json";
    const notes = join(root, "examples/mosaic-notes/dist/mosaic", reference.replace("/mf-release.json", ""));
    const producer = "app.mosaic-notes.sdk", capability = "app.mosaic-notes.personal";
    const files = { browser: new Map<string, Buffer>(), node: new Map<string, Buffer>() };
    const indexed = { browser: {}, node: {} };
    const sample = JSON.parse(await readFile(join(root, "examples/application-declarations/notes", reference), "utf8"));
    const { readdir } = await import("node:fs/promises");
    const { createHash } = await import("node:crypto");
    for (const target of ["browser", "node"] as const) {
        for (const file of (await readdir(join(notes, target))).sort()) {
            if (file !== "mf-stats.json") files[target].set(file, await readFile(join(notes, target, file)));
        }
        indexed[target] = { manifest: "mf-manifest.json", digest: verifyBundle(files[target], producer, target).digest,
            files: Object.fromEntries([...files[target]].map(([path, bytes]) => [path, createHash("sha256").update(bytes).digest("hex")])) };
    }
    const manifest = { manifestVersion: 2, appKey: "mosaic-notes", name: "Notes", entries: [{ id: "notes", type: "page", pathPattern: "/notes/*" }],
        description: "Private notes with optional publication.",
        healthPath: "/health", requests: [{ code: "shell-config:read", reason: "Read internal SDK configuration" }], mfReleases: [reference] };
    let release = { ...sample, targets: indexed };
    const nextReference = reference.replace("1.0.0", "1.1.0");
    const missingReference = reference.replace("1.0.0", "2.0.0");
    let entered: () => void, continuePull: () => void;
    const downloading = new Promise<void>(resolve => { entered = resolve; });
    const canComplete = new Promise<void>(resolve => { continuePull = resolve; });
    let hold = false, artifactRequests = 0;
    const server = createServer(async (req, res) => {
        res.setHeader("Connection", "close");
        if (req.headers.authorization || req.headers.cookie) { res.writeHead(403).end(); return; }
        if (req.url === "/.well-known/mosaic-manifest") { res.end(JSON.stringify(manifest)); return; }
        if (req.url === reference || req.url === nextReference) {
            res.end(JSON.stringify({ ...release, version: req.url === reference ? "1.0.0" : "1.1.0" }));
            return;
        }
        const match = /^\/\.well-known\/mosaic-mf\/sdk\/1\.[01]\.0\/(browser|node)\/(.+)$/.exec(req.url ?? "");
        if (match) artifactRequests++;
        const bytes = match && files[match[1]].get(match[2]);
        if (hold && req.url.includes("/1.1.0/") && bytes) {
            hold = false;
            entered();
            await canComplete;
        }
        if (!bytes) res.writeHead(404).end();
        else res.end(bytes);
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
        manifest.mfReleases.push(missingReference);
        const candidate = await applications.register(origin, "admin");
        expect(candidate.state).toBe("pending");
        expect(candidate.candidate?.mfPreview).toEqual({ unavailable: 1, packages: [{
            producer, version: "1.0.0", capabilities: [{ id: capability, major: 1, description: sample.capabilities[0].description, targets: ["browser", "node"] }],
        }] });
        expect(artifactRequests).toBe(0);
        expect(await repo.count()).toBe(0);
        expect(await mfs.list()).toEqual([]);
        await expect(publicApp.get("mosaic-notes")).rejects.toThrow("APPLICATION_NOT_PUBLIC");
        await mfs.sweep();
        expect(artifactRequests).toBe(0);
        manifest.mfReleases.pop();
        await applications.observe(candidate.serviceId);
        const integrated = await applications.approve("mosaic-notes", { expectedServiceId: candidate.serviceId,
            expectedRevision: candidate.serviceRevision, expectedSourceRevision: candidate.sourceRevision,
            expectedDeploymentAttempt: null, expectedFingerprint: candidate.candidate!.integrationFingerprint, grants: ["shell-config:read"] }, "admin");
        expect((await mfs.list())[0]).toMatchObject({ serviceId: candidate.serviceId, publisherKey: "mosaic-notes" });
        await expect(db.transaction(tx => reserveMfNamespace(tx, candidate.serviceId + 1, "mosaic-notes")))
            .rejects.toThrow("MF_NAMESPACE_CONFLICT");
        await mfs.sweep();
        const row = await repo.findOneOrFail({ producer, version: "1.0.0" });
        expect(artifactRequests).toBeGreaterThan(0);
        expect(await registry.published("browser", row.declaration.targets.browser!.digest)).toBeUndefined();
        expect((await mfs.publisherDetails([String(candidate.serviceId)])).get(String(candidate.serviceId)))
            .toEqual({ key: "mosaic-notes", name: "Notes", description: manifest.description });
        await Promise.all([mfs.observe(candidate.serviceId), mfs.observe(candidate.serviceId)]);
        expect(await repo.count()).toBe(1);
        const conflictingRelease = { ...release, capabilities: sample.capabilities.map(cap => ({ ...cap, usage: "Conflicting usage" })) };
        const validRelease = release;
        release = conflictingRelease;
        await mfs.observe(candidate.serviceId);
        expect((await mfs.list())[0].error).toBe("MF_VERSION_ALREADY_REGISTERED");
        expect(await repo.count()).toBe(1);
        release = validRelease;
        manifest.mfReleases = [nextReference];
        await applications.observe(candidate.serviceId);
        hold = true;
        const operation = mfs.observe(candidate.serviceId);
        await downloading;
        manifest.mfReleases = [reference];
        await applications.observe(candidate.serviceId);
        continuePull();
        await operation;
        expect(await repo.count({ producer, version: "1.1.0" })).toBe(0);
        const consumer = await identities.issue("mosaic-notes", candidate.serviceId, [capability]);
        expect(await identities.consumer(consumer.credential)).toEqual([capability]);
        await registry.select(producer, row.version, 0, "admin", false, (tx, owner) => mfs.authorizeFirst(tx, owner, producer));
        const pub = await applications.setPublic("mosaic-notes", { expectedServiceId: candidate.serviceId, expectedRevision: integrated.serviceRevision }, true);
        const projection = await publicApp.get("mosaic-notes");
        expect(projection).toMatchObject({ appKey: "mosaic-notes", registryRevision: 1,
            entries: [{ type: "page", path: "/notes/*" }], browserCapabilities: [{ id: capability, version: row.version }] });
        expect(JSON.stringify(projection)).not.toMatch(/127\.0\.0\.1|shell-config|\/health|node/);
        // A newer package remains inactive until selected, regardless of metadata changes.
        const next = await registry.submit(producer, { id: String(candidate.serviceId), key: "mosaic-notes" }, {
            ...row.declaration, version: "1.1.0", capabilities: row.declaration.capabilities.map(cap => ({ ...cap, major: 2 })),
        }, { browser: verifyBundle(files.browser, producer, "browser"), node: verifyBundle(files.node, producer, "node") });
        expect((await publicApp.get("mosaic-notes")).registryRevision).toBe(1);
        await registry.select(producer, next.version, 1, "admin", false, (tx, owner) => mfs.authorizeFirst(tx, owner, producer));
        expect(await publicApp.get("mosaic-notes")).toMatchObject({ registryRevision: 2, browserCapabilities: [{ version: next.version }] });
        await registry.select(producer, row.version, 2, "admin");
        expect(await publicApp.get("mosaic-notes")).toMatchObject({ registryRevision: 3, browserCapabilities: [{ version: row.version }] });
        const conflictProducer = "app.mosaic-notes.other";
        const conflictFiles = Object.fromEntries((["browser", "node"] as const).map(target => {
            const filesForTarget = new Map(files[target]);
            const mf = JSON.parse(filesForTarget.get("mf-manifest.json")!.toString("utf8"));
            const name = expectedContainer(conflictProducer, target);
            Object.assign(mf, { name, id: name });
            Object.assign(mf.metaData, { name, globalName: name });
            filesForTarget.set("mf-manifest.json", Buffer.from(JSON.stringify(mf)));
            return [target, verifyBundle(filesForTarget, conflictProducer, target)];
        }));
        const conflictTargets = Object.fromEntries(Object.entries(conflictFiles).map(([target, bundle]) =>
            [target, { manifest: "mf-manifest.json", digest: bundle.digest }]));
        await registry.submit(conflictProducer, { id: String(candidate.serviceId), key: "mosaic-notes" },
            { ...row.declaration, targets: conflictTargets }, conflictFiles);
        await expect(registry.select(conflictProducer, row.version, 3, "admin")).rejects.toThrow("MF_ACTIVE_CAPABILITY_CONFLICT");
        expect((await registry.view()).revision).toBe(3);
        await applications.setEnabled("mosaic-notes", { expectedServiceId: pub.serviceId, expectedRevision: pub.serviceRevision }, false);
        await expect(publicApp.get("mosaic-notes")).rejects.toThrow("APPLICATION_NOT_PUBLIC");
        expect((await registry.view()).selected[producer]).toBe("1.0.0");
    } finally {
        continuePull();
        await new Promise<void>(resolve => server.close(() => resolve()));
        await db.close();
        await rm(dir, { recursive: true, force: true });
        names.forEach((name, index) => { if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index]; });
    }
});
