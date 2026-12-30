import express from "express";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { get } from "node:http";
import { randomUUID } from "node:crypto";
import { Connection, createConnection, Repository } from "typeorm";
import { MfCapabilityRegistry1794800000000 } from "../../migrations/1794800000000-MfCapabilityRegistry";
import { CapabilityArtifacts, readBundle, verifyBundle } from "./capability-artifacts";
import { MF_ENTITIES as entities, MfRelease, MfSnapshot } from "./capability-registry.entity";
import { CapabilityRegistry } from "./capability-registry.service";
import { PackageDeclaration, TARGETS, Target } from "./capability-registry.contract";
import { mountRegistryAssets } from "./registry-assets";

const root = resolve(__dirname, "../../../../..");
const producer = "platform.content";
const owner = { id: "mosaic-platform-release", key: "platform", official: true };
const foreign = { id: "external-service", key: "editor" };
const request = (url: string) => new Promise<{ status: number; cacheControl?: string; body: string }>((yes, no) => {
    get(url, response => {
        const chunks: Buffer[] = [];
        response.on("data", chunk => chunks.push(chunk));
        response.on("end", () => yes({ status: response.statusCode, cacheControl: response.headers["cache-control"], body: Buffer.concat(chunks).toString("utf8") }));
        response.on("error", no);
    }).on("error", no);
});

describe("central MF registry on fresh SQLite", () => {
    let dir: string, db: Connection, registry: CapabilityRegistry, assets: CapabilityArtifacts;
    async function open() {
        db = await createConnection({
            type: "better-sqlite3", database: join(dir, "store.sqlite"), name: randomUUID(),
            entities, migrations: [MfCapabilityRegistry1794800000000], synchronize: false,
        });
        await db.runMigrations();
        assets = Object.assign(new CapabilityArtifacts(), { root: join(dir, "assets") });
        registry = new CapabilityRegistry(db, assets);
    }
    beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), "mosaic-mf-")); await open(); });
    afterAll(async () => { await db?.close(); await rm(dir, { recursive: true, force: true }); });

    it("reserves official names before setup and imports actual bundles without app mappings", async () => {
        await expect(registry.submit(producer, foreign, {}, {})).rejects.toThrow("MF_PRODUCER_RESERVED");
        const invalidCapability = { version: "1.0.0", targets: {}, capabilities: [{ id: "content.articles" }] };
        await expect(registry.submit("app.editor.x", foreign, invalidCapability, {})).rejects.toThrow("MF_CAPABILITY_RESERVED");
        await registry.importOfficial(root, true);
        const { browser, node } = await registry.projections(false);
        const commercePackaged = existsSync(join(root, "packages/commerce-web-sdk/dist/mf/browser"));
        expect(browser.revision).toBe(commercePackaged ? 4 : 3);
        expect(node.revision).toBe(browser.revision);
        expect(Object.keys(browser.capabilities)).toHaveLength(commercePackaged ? 12 : 11);
        expect(Object.keys(node.capabilities)).toHaveLength(10);
        for (const snapshot of [browser, node])
            expect(snapshot.capabilities["platform.navigation"]).toMatchObject({ producer: "platform.shell", expose: "./navigation" });
        const pinned = await registry.browserProjection(true);
        const legacy = await registry.browserProjection(false);
        expect(pinned).toEqual(browser);
        expect(legacy).toEqual({ ...pinned, capabilities: { ...pinned.capabilities,
            "platform.navigation": { ...(pinned.capabilities["platform.navigation"] as object), contractMajor: 1 },
        } });
        expect(browser.capabilities["content.articles"]).toMatchObject({ producer, target: "browser" });
        expect(node.capabilities["content.articles"]).toMatchObject({ producer, target: "node" });
        expect(browser.capabilities["content.entries"]).toMatchObject({ producer, target: "browser", expose: "./entries" });
        expect(node.capabilities["content.entries"]).toMatchObject({ producer, target: "node", expose: "./entries" });
        if (commercePackaged) expect(browser.capabilities["commerce.buyer"]).toMatchObject({ producer: "platform.commerce", target: "browser" });
        expect(node.capabilities["commerce.buyer"]).toBeUndefined();
        await expect(registry.select(producer, null, browser.revision, "admin")).rejects.toThrow("MF_OFFICIAL_RELEASE_ONLY");
    });

    it("changes both ends and all same-package capabilities in one revision; keeps published files after rollback and reopen", async () => {
        const first = await registry.view();
        const repo = db.getRepository(MfRelease);
        const original = await repo.findOneOrFail({ producer, version: first.selected[producer] });
        const declaration: PackageDeclaration = JSON.parse(JSON.stringify(original.declaration));
        declaration.version = "2.0.0";
        const bundles = {} as Record<Target, ReturnType<typeof verifyBundle>>;
        for (const target of TARGETS) {
            const bundle = await readBundle(assets.directory(target, original.declaration.targets[target].digest));
            const entry = bundle.get("remoteEntry.js");
            bundle.set("remoteEntry.js", Buffer.concat([entry, Buffer.from("\n/* second release */\n")]));
            bundles[target] = verifyBundle(bundle, producer, target);
            declaration.targets[target].digest = bundles[target].digest;
        }
        const incomplete = { ...bundles, node: undefined };
        await expect(registry.submit(producer, owner, declaration, incomplete)).rejects.toThrow("MF_DECLARATION_ASSET_MISMATCH");
        const replacedExport = JSON.parse(JSON.stringify(declaration));
        replacedExport.capabilities.find(cap => cap.id === "content.articles").exposes.browser = "./site";
        await expect(registry.submit(producer, owner, replacedExport, bundles)).rejects.toThrow("MF_OFFICIAL_EXPORT_CHANGED");
        const [left, right] = await Promise.all([
            registry.submit(producer, owner, declaration, bundles), registry.submit(producer, owner, declaration, bundles),
        ]);
        expect(left.fingerprint).toBe(right.fingerprint);
        expect(await repo.count({ producer, version: declaration.version })).toBe(1);
        expect(await registry.published("browser", bundles.browser.digest)).toBeUndefined();
        const change = { ...declaration, capabilities: declaration.capabilities.map(cap => ({ ...cap, description: `new ${cap.id}` })) };
        await expect(registry.submit(producer, owner, change, bundles)).rejects.toThrow("MF_VERSION_ALREADY_REGISTERED");
        const candidateChunk = join(assets.directory("node", bundles.node.digest), "remoteEntry.js");
        await rename(candidateChunk, candidateChunk + ".backup");
        try {
            await expect(registry.select(producer, declaration.version, first.revision, owner.id, true)).rejects.toThrow("MF_ARTIFACT_MISSING_OR_CORRUPT");
            expect(await registry.view()).toEqual(first);
            expect(await registry.published("node", bundles.node.digest)).toBeUndefined();
        } finally { await rename(candidateChunk + ".backup", candidateChunk); }
        const insert = Repository.prototype.insert;
        const fault = jest.spyOn(Repository.prototype, "insert").mockImplementation(function (this: Repository<any>, input) {
            if (this.target === MfSnapshot) return Promise.reject(new Error("INJECTED_SNAPSHOT_WRITE_FAILURE"));
            return insert.call(this, input);
        });
        try {
            await expect(registry.select(producer, declaration.version, first.revision, owner.id, true)).rejects.toThrow("INJECTED_SNAPSHOT_WRITE_FAILURE");
        } finally { fault.mockRestore(); }
        expect(await registry.view()).toEqual(first);
        expect(await registry.published("node", bundles.node.digest)).toBeUndefined();
        await registry.select(producer, declaration.version, first.revision, owner.id, true);
        const { browser, node } = await registry.projections(false);
        for (const end of [browser, node]) for (const id of ["content.articles", "i18n.messages"]) {
            expect(end.capabilities[id]).toMatchObject({ version: "2.0.0", target: end.target, producer });
        }
        await expect(registry.select(producer, declaration.version, first.revision, owner.id, true)).rejects.toThrow("MF_REVISION_CONFLICT");
        await registry.select(producer, original.version, browser.revision, owner.id, true);
        expect(await db.getRepository(MfSnapshot).count()).toBe(first.revision + 2);
        await db.close(); await open(); await registry.importOfficial(root, true);
        expect(await registry.view()).toMatchObject({ revision: first.revision + 2, selected: { [producer]: original.version } });
        const app = express();
        mountRegistryAssets(app, registry, assets);
        const server = app.listen(0, "127.0.0.1");
        await once(server, "listening");
        const port = (server.address() as { port: number }).port;
        try {
            const response = await request(`http://127.0.0.1:${port}/_mosaic/mf/asset/browser/${bundles.browser.digest}/remoteEntry.js`);
            expect(response.status).toBe(200);
            expect(response.cacheControl).toContain("immutable");
            expect(response.body).toContain("second release");
            const missing = await request(`http://127.0.0.1:${port}/_mosaic/mf/asset/browser/${"0".repeat(64)}/remoteEntry.js`);
            expect(missing.status).toBe(404);
        } finally { await new Promise<void>(done => server.close(() => done())); }
    });
});
