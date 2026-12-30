import express from "express";
import { mkdir, mkdtemp, rename, rm, symlink } from "node:fs/promises";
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
import { expectedContainer, PackageDeclaration, TARGETS, Target } from "./capability-registry.contract";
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
        for (const key of [producer, "mosaic.content", "mosaic.extension"])
            await expect(registry.submit(key, foreign, {}, {})).rejects.toThrow("MF_PRODUCER_RESERVED");
        const invalidCapability = { version: "1.0.0", targets: {}, capabilities: [{ id: "content.articles" }] };
        await expect(registry.submit("app.editor.x", foreign, invalidCapability, {})).rejects.toThrow("MF_CAPABILITY_RESERVED");
        await expect(registry.submit("app.editor.x", foreign, {
            ...invalidCapability, capabilities: [{ id: "mosaic.content.future" }],
        }, {})).rejects.toThrow("MF_CAPABILITY_RESERVED");
        await registry.importOfficial(root, true);
        const { browser, node } = await registry.projections(false);
        const commercePackaged = existsSync(join(root, "packages/commerce-web-sdk/dist/mf/browser"));
        expect(browser.revision).toBe(1);
        expect(browser.generation).toBe("legacy");
        expect(node.revision).toBe(browser.revision);
        expect(Object.keys(browser.capabilities)).toHaveLength(commercePackaged ? 12 : 11);
        expect(Object.keys(node.capabilities)).toHaveLength(10);
        for (const snapshot of [browser, node])
            expect(snapshot.capabilities["platform.navigation"]).toMatchObject({ producer: "platform.shell", expose: "./navigation" });
        const pinned = await registry.browserProjection("2");
        const legacy = await registry.browserProjection();
        const { generation: _generation, ...legacyShape } = browser;
        expect(pinned).toEqual(legacyShape);
        expect(await registry.browserProjection("3")).toEqual(browser);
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
    it("atomically selects a matched official namespace and restores the rollback set without removing immutable assets", async () => {
        const legacy = await registry.view();
        const legacyProjection = await registry.browserProjection("2");
        const installed = await registry.browse();
        const next = Object.fromEntries(installed.producers
            .filter(item => item.official && item.key.startsWith("mosaic."))
            .map(item => [item.key, item.releases.at(-1)!.version]));
        expect(Object.keys(next)).toEqual(expect.arrayContaining(["mosaic.auth", "mosaic.content", "mosaic.shell"]));

        await expect(registry.select("mosaic.shell", next["mosaic.shell"], legacy.revision, owner.id, true))
            .rejects.toThrow("MF_OFFICIAL_SET_REQUIRED");
        await expect(registry.selectOfficialSet({ ...next, "platform.shell": legacy.selected["platform.shell"] },
            legacy.revision, owner.id)).rejects.toThrow("MF_INVALID_OFFICIAL_SET");
        await expect(registry.selectOfficialSet({ ...next, "mosaic.auth": "0.0.0" }, legacy.revision, owner.id))
            .rejects.toThrow("MF_RELEASE_NOT_FOUND");
        expect(await registry.view()).toEqual(legacy);

        const auth = await db.getRepository(MfRelease).findOneOrFail({ producer: "mosaic.auth", version: next["mosaic.auth"] });
        const path = join(assets.directory("node", auth.declaration.targets.node.digest), "remoteEntry.js");
        await rename(path, path + ".backup");
        try {
            await expect(registry.selectOfficialSet(next, legacy.revision, owner.id)).rejects.toThrow("MF_ARTIFACT_MISSING_OR_CORRUPT");
            expect(await registry.view()).toEqual(legacy);
        } finally { await rename(path + ".backup", path); }

        const originalInsert = Repository.prototype.insert;
        const fault = jest.spyOn(Repository.prototype, "insert").mockImplementation(function (this: Repository<any>, input) {
            return this.target === MfSnapshot ? Promise.reject(new Error("INJECTED_MF_SET_FAILURE")) : originalInsert.call(this, input);
        });
        try {
            await expect(registry.selectOfficialSet(next, legacy.revision, owner.id)).rejects.toThrow("INJECTED_MF_SET_FAILURE");
        } finally { fault.mockRestore(); }
        expect(await registry.view()).toEqual(legacy);
        expect(await registry.published("browser", auth.declaration.targets.browser.digest)).toBeUndefined();

        const snapshot = await registry.selectOfficialSet(next, legacy.revision, owner.id);
        expect(snapshot).toEqual({ revision: legacy.revision + 1, selected: next });
        const { browser, node } = await registry.projections(false);
        expect(await registry.browserProjection("3")).toEqual(browser);
        expect(await registry.browserProjection("2")).toEqual({ ...legacyProjection, revision: snapshot.revision });
        expect((await registry.browserProjection()).capabilities["platform.navigation"]).toMatchObject({ contractMajor: 1 });
        expect((await registry.projections(false, undefined, true)).node).toMatchObject({ revision: snapshot.revision, generation: "legacy" });
        for (const end of [browser, node]) {
            expect(end).toMatchObject({ revision: snapshot.revision, generation: "mosaic" });
            expect(Object.keys(end.capabilities).every(id => id.startsWith("mosaic."))).toBe(true);
            expect(end.capabilities["mosaic.navigation"]).toMatchObject({ producer: "mosaic.shell", contractMajor: 2 });
        }
        expect(Object.keys(browser.capabilities)).toHaveLength(next["mosaic.commerce"] ? 12 : 11);
        expect(Object.keys(node.capabilities)).toHaveLength(10);
        expect(node.capabilities["mosaic.commerce.buyer"]).toBeUndefined();

        // An established publisher cannot use an official container in its own release.
        await expect(readBundle(assets.directory("node", auth.declaration.targets.node.digest))
            .then(bundle => verifyBundle(bundle, "app.editor.auth", "node"))).rejects.toThrow("MF_INCOMPATIBLE_MANIFEST");
        await expect(registry.selectOfficialSet(legacy.selected, legacy.revision, owner.id)).rejects.toThrow("MF_REVISION_CONFLICT");
        const rolledBack = await registry.selectOfficialSet(legacy.selected, snapshot.revision, owner.id);
        expect(rolledBack).toEqual({ revision: snapshot.revision + 1, selected: legacy.selected });
        expect(await registry.browserProjection("3")).toMatchObject({ revision: rolledBack.revision, generation: "legacy" });
        expect(await registry.published("node", auth.declaration.targets.node.digest)).toMatchObject({ producer: "mosaic.auth" });
        await expect(assets.verifyInstalled("node", auth.declaration.targets.node.digest, "mosaic.auth")).resolves.toBeDefined();

        // Sites can opt into the renamed runtime without selecting the optional buyer capability.
        const { "mosaic.commerce": ignored, ...withoutCommerce } = next;
        const selection = await registry.selectOfficialSet(withoutCommerce, rolledBack.revision, owner.id);
        const optional = await registry.projections(false);
        expect(optional.browser.revision).toBe(selection.revision);
        expect(Object.keys(optional.browser.capabilities)).toHaveLength(11);
        expect(optional.browser.capabilities["mosaic.shell"]).toBeDefined();
        expect(optional.browser.capabilities["mosaic.commerce.buyer"]).toBeUndefined();

        // Bootstrap on restart stages artifacts without resetting the live namespace or revision.
        await db.close(); await open(); await registry.importOfficial(root, true);
        expect(await registry.view()).toEqual(selection);
        expect((await registry.browserProjection("2")).revision).toBe(selection.revision);
    });

    it("keeps extension selection and Node credentials current for both official generations", async () => {
        const flags = ["MOSAIC_MF_EXTENSIONS", "MOSAIC_MF_NODE_EXTENSIONS"];
        const previous = Object.fromEntries(flags.map(key => [key, process.env[key]]));
        for (const key of flags) process.env[key] = "true";
        try {
            const key = "app.editor.fixture";
            const id = "app.editor.article";
            const bundle = (target: Target) => {
                const name = expectedContainer(key, target);
                const assets = { js: { sync: [], async: [] }, css: { sync: [], async: [] } };
                const manifest = { name, id: name, remotes: [], shared: [],
                    metaData: { name, globalName: name, publicPath: "auto", remoteEntry: {
                        path: "", name: "remoteEntry.js", type: target === "browser" ? "global" : "commonjs-module",
                    }},
                    exposes: [{ name: "article", path: "./article", assets }] };
                return verifyBundle(new Map([["mf-manifest.json", Buffer.from(JSON.stringify(manifest))],
                    ["remoteEntry.js", Buffer.from("/* test */")]]), key, target);
            };
            const browser = bundle("browser"), node = bundle("node");
            const candidate = await registry.submit(key, foreign, {
                version: "1.0.0",
                targets: {
                    browser: { digest: browser.digest, manifest: "mf-manifest.json" },
                    node: { digest: node.digest, manifest: "mf-manifest.json" },
                },
                capabilities: [{ id, major: 1, description: "Test Article", usage: "test",
                    exposes: { browser: "./article", node: "./article" } }],
            }, { browser, node });
            const current = await registry.view();
            const enabled = await registry.select(key, candidate.version, current.revision, "admin");
            for (const format of ["2", "3"] as const) {
                const projection = await registry.browserProjection(format);
                expect(projection.revision).toBe(enabled.revision);
                expect(projection.capabilities[id]).toMatchObject({ producer: key });
                expect((await registry.projections(false, () => false, format === "2")).node.capabilities[id]).toBeUndefined();
                expect((await registry.projections(false, (_producer, cap) => cap === id, format === "2"))
                    .node.capabilities[id]).toMatchObject({ producer: key });
            }
            const stopped = await registry.select(key, null, enabled.revision, "admin");
            for (const format of ["2", "3"] as const) {
                const projection = await registry.browserProjection(format);
                expect(projection.revision).toBe(stopped.revision);
                expect(projection.capabilities[id]).toBeUndefined();
            }
        } finally {
            for (const key of flags) {
                if (previous[key] === undefined) delete process.env[key];
                else process.env[key] = previous[key];
            }
        }
    });

    it("can bootstrap a fresh registry from the renamed packaged releases without a Commerce install", async () => {
        const staged = join(dir, "renamed-stock");
        await mkdir(join(staged, "mosaic"), { recursive: true });
        for (const [role, pkg] of [["shell", "shell"], ["auth", "auth-sdk"], ["content", "client-sdk"]]) {
            await symlink(join(root, "packages", pkg, "dist", "mf", "mosaic"), join(staged, "mosaic", role));
        }
        const isolated = await createConnection({
            type: "better-sqlite3", database: join(dir, "clean-mosaic.sqlite"), name: randomUUID(),
            entities, migrations: [MfCapabilityRegistry1794800000000], synchronize: false,
        });
        try {
            await isolated.runMigrations();
            const clean = new CapabilityRegistry(isolated, assets);
            await clean.importOfficial(staged);
            const { browser, node } = await clean.projections(false);
            expect(browser).toMatchObject({ revision: 1, generation: "mosaic" });
            expect(browser.capabilities["mosaic.commerce.buyer"]).toBeUndefined();
            expect(Object.keys(browser.capabilities)).toHaveLength(11);
            expect(Object.keys(node.capabilities)).toHaveLength(10);
            await expect(clean.browserProjection("2")).rejects.toThrow("MF_LEGACY_PROJECTION_UNAVAILABLE");
        } finally { await isolated.close(); }
    });

});
