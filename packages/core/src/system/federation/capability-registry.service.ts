import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap, ServiceUnavailableException } from "@nestjs/common";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { Connection, EntityManager } from "typeorm";
import { serializeSqliteTransaction } from "../../shared/database/transaction";
import { CapabilityArtifacts, readBundle, sha256, verifyBundle, VerifiedBundle } from "./capability-artifacts";
import { canonical, ID, normalizePackage, officialGeneration, OFFICIAL, PackageDeclaration, Publisher, record, TARGETS, Target } from "./capability-registry.contract";
import { MfHead, MfProducer, MfPublishedAsset, MfRelease, MfSnapshot } from "./capability-registry.entity";
import { mfNodeExtensions } from "./capability-identity.service";

const official = { id: "mosaic-platform-release", key: "platform", official: true } as const;
const own = Object.hasOwn;
type Authorize = (tx: EntityManager) => Promise<void>;

@Injectable()
export class CapabilityRegistry implements OnApplicationBootstrap {
    constructor(private readonly db: Connection, private readonly artifacts: CapabilityArtifacts) {}

    private transaction<T>(work: (tx: EntityManager) => Promise<T>): Promise<T> {
        return serializeSqliteTransaction(this.db, async () => {
            for (let attempt = 0; ; attempt++) {
                try { return await this.db.transaction("SERIALIZABLE", work); }
                catch (e) {
                    const code = e?.driverError?.code || e?.code;
                    if (!["SQLITE_BUSY", "SQLITE_BUSY_SNAPSHOT", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY",
                        "ER_DUP_ENTRY", "ER_LOCK_DEADLOCK", "ER_LOCK_WAIT_TIMEOUT", "40001", "40P01", "23505"].includes(code)) throw e;
                    if (attempt >= 7) throw new ConflictException("MF_CONCURRENT_UPDATE");
                    await wait(5 * (attempt + 1));
                }
            }
        });
    }

    async onApplicationBootstrap() {
        if (process.env.MOSAIC_MF_OFFICIAL_ROOT) await this.importOfficial(process.env.MOSAIC_MF_OFFICIAL_ROOT);
        else if (process.env.MOSAIC_MF_WORKSPACE_ROOT) await this.importOfficial(process.env.MOSAIC_MF_WORKSPACE_ROOT, true);
    }

    async importOfficial(root: string, useWorkspace = false) {
        const candidates = { legacy: {}, mosaic: {} } as Record<ReturnType<typeof officialGeneration>, Record<string, string>>;
        for (const [key, producer] of Object.entries(OFFICIAL)) {
            const output = useWorkspace
                ? join(root, "packages", producer.workspacePackage, "dist", "mf")
                : root;
            const generation = producer.generation === "mosaic" ? ["mosaic"] : [];
            const location = useWorkspace ? join(output, ...generation) : join(output, ...generation, producer.folder);
            const targets: PackageDeclaration["targets"] = {};
            const artifacts: Partial<Record<Target, VerifiedBundle>> = {};
            if (!existsSync(join(location, "browser"))) continue;
            for (const target of TARGETS) {
                if (!Object.values(producer.exports).some(([, ...supported]) => supported.includes(target))) continue;
                const bundle = verifyBundle(await readBundle(join(location, target), true), key, target);
                artifacts[target] = bundle;
                targets[target] = { manifest: "mf-manifest.json", digest: bundle.digest };
            }
            const build = JSON.parse(artifacts.browser.files.get("mf-manifest.json").toString("utf8")).metaData.buildInfo.buildVersion;
            if (typeof build !== "string" || !/^\d+\.\d+\.\d+$/.test(build)) throw new Error("Invalid Mosaic official MF build version");
            let navigationMajor = 1;
            if (producer.role === "shell") {
                const contract = (target: Target) => artifacts[target]?.files.get("mosaic-navigation-contract.json")?.toString("utf8");
                const browser = contract("browser");
                const node = contract("node");
                if (browser !== node || browser !== undefined && browser !== '{"major":2}' ||
                    producer.generation === "mosaic" && browser === undefined)
                    throw new Error("Invalid Mosaic navigation contract marker");
                if (browser !== undefined) navigationMajor = 2;
            }
            const declaration = {
                version: `${build}+${sha256(canonical(targets))}`, targets,
                capabilities: Object.entries(producer.exports).map(([id, [path, ...supported]]) => ({
                    id, major: id.endsWith(".navigation") ? navigationMajor : 1, description: `Official Mosaic capability: ${id}`,
                    usage: id === key && producer.role === "shell" ? "startShell({ bootstrap, loader, host })" : `await shell.getSdk('${id}')`,
                    exposes: Object.fromEntries(supported.map(target => [target, path])),
                })),
            };
            const release = await this.submit(key, official, declaration, artifacts);
            candidates[producer.generation][key] = release.version;
        }
        // Existing selections win. Repair only missing mandatory roles from a partial historical bootstrap.
        // A new Commerce release remains a candidate until the operator activates it.
        for (let attempt = 0; ; attempt++) {
            const current = await this.view();
            const active = Object.fromEntries(Object.entries(current.selected).filter(([key]) => own(OFFICIAL, key)));
            const hasOfficial = Object.keys(active).length > 0;
            const generation = hasOfficial ? officialGeneration(active) : Object.keys(candidates.legacy).length ? "legacy" : "mosaic";
            const missing = Object.entries(OFFICIAL).filter(([key, item]) =>
                item.generation === generation && !item.optional && !own(active, key));
            if (!missing.length) return;
            const next = hasOfficial ? { ...active } : { ...candidates[generation] };
            for (const [key] of missing) if (candidates[generation][key]) next[key] = candidates[generation][key];
            try {
                await this.selectOfficialSet(next, current.revision, official.id);
                return;
            } catch (error) {
                if (attempt >= 3 || !(error instanceof ConflictException) || error.message !== "MF_REVISION_CONFLICT") throw error;
            }
        }
    }

    async submit(producer: string, owner: Publisher, raw: unknown, bundles: Partial<Record<Target, VerifiedBundle>>, authorize?: Authorize) {
        const declaration = normalizePackage(raw, producer, owner);
        const fingerprint = sha256(canonical(declaration));
        for (const target of TARGETS) {
            const bundle = bundles[target], asset = declaration.targets[target];
            if (Boolean(bundle) !== Boolean(asset) || (bundle && (bundle.digest !== asset.digest ||
                declaration.capabilities.some(cap => cap.exposes[target] && !bundle.exposes.has(cap.exposes[target])))))
                throw new BadRequestException("MF_DECLARATION_ASSET_MISMATCH");
            if (bundle) await this.artifacts.install(target, bundle);
        }
        return this.transaction(async tx => {
            await authorize?.(tx);
            const producers = tx.getRepository(MfProducer), releases = tx.getRepository(MfRelease);
            const current = await producers.findOne(producer);
            if (current && (current.owner !== owner.id || current.official !== Boolean(owner.official))) throw new ForbiddenException("MF_WRONG_OWNER");
            if (!current) await producers.insert({ key: producer, official: Boolean(owner.official), owner: owner.id });
            const existing = await releases.findOne({ producer, version: declaration.version });
            if (existing) {
                if (existing.fingerprint !== fingerprint) throw new ConflictException("MF_VERSION_ALREADY_REGISTERED");
                return existing;
            }
            const row = { producer, version: declaration.version, fingerprint, declaration, published: false };
            await releases.insert(row);
            return row;
        });
    }

    async view(tx = this.db.manager) {
        const { revision } = await tx.getRepository(MfHead).findOneOrFail(1);
        const selected = revision ? (await tx.getRepository(MfSnapshot).findOneOrFail(revision)).selected : {};
        return { revision, selected };
    }

    private async verifyRelease(release: MfRelease) {
        for (const target of TARGETS) {
            const asset = release.declaration.targets[target];
            if (asset) await this.artifacts.verifyInstalled(target, asset.digest, release.producer);
        }
    }

    private async publish(tx: EntityManager, candidate: MfRelease, selected: Record<string, string>) {
        await this.assertNoCapabilityConflict(tx, candidate, selected);
        const { producer, version } = candidate;
        if (!candidate.published) await tx.getRepository(MfRelease).update({ producer, version }, { published: true });
        const assets = tx.getRepository(MfPublishedAsset);
        for (const target of TARGETS) {
            const asset = candidate.declaration.targets[target];
            if (!asset) continue;
            const keys = candidate.declaration.capabilities.filter(capability => capability.exposes[target]).map(capability => capability.id);
            const published = await assets.findOne({ target, digest: asset.digest });
            if (!published) await assets.insert({ target, digest: asset.digest, producer, capabilities: keys });
            else if (published.producer !== producer || canonical(published.capabilities) !== canonical(keys))
                throw new ConflictException("MF_PUBLISHED_ARTIFACT_SCOPE_CHANGED");
        }
        selected[producer] = version;
    }

    private async snapshot(tx: EntityManager, expected: number, selected: Record<string, string>, event: MfSnapshot["event"]) {
        if (expected >= 2147483646) throw new ServiceUnavailableException("MF_REVISION_EXHAUSTED");
        const revision = expected + 1;
        const updated = await tx.getRepository(MfHead).update({ id: 1, revision: expected }, { revision });
        if (updated.affected !== 1) throw new ConflictException("MF_REVISION_CONFLICT");
        await tx.getRepository(MfSnapshot).insert({ revision, selected, event });
        return { revision, selected };
    }

    async selectOfficialSet(raw: unknown, expected: number, actor: string) {
        const versions = record(raw) as Record<string, string>;
        const keys = Object.keys(versions);
        if (!Number.isSafeInteger(expected) || expected < 0 || keys.length < 3 || keys.length > 4 ||
            keys.some(key => !own(OFFICIAL, key) || typeof versions[key] !== "string" || !versions[key] || versions[key].length > 100))
            throw new BadRequestException("MF_INVALID_OFFICIAL_SET");
        const generation = officialGeneration(versions);
        if (Object.entries(OFFICIAL).some(([key, item]) =>
            item.generation === generation ? !item.optional && !own(versions, key) : own(versions, key)))
            throw new BadRequestException("MF_INVALID_OFFICIAL_SET");

        const before = await this.view();
        if (before.revision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
        const { selected } = before;
        const previousGeneration = officialGeneration(selected);
        const previousShell = Object.keys(selected).find(key => OFFICIAL[key]?.role === "shell");
        const releases = this.db.getRepository(MfRelease);
        const candidates = await Promise.all(keys.map(async producer => {
            const release = await releases.findOne({ producer, version: versions[producer] });
            const publisher = await this.db.getRepository(MfProducer).findOne(producer);
            if (!release || !publisher?.official || publisher.owner !== official.id)
                throw new NotFoundException("MF_RELEASE_NOT_FOUND");
            await this.verifyRelease(release);
            return release;
        }));
        if (previousShell && previousGeneration !== generation) {
            const old = await releases.findOneOrFail({ producer: previousShell, version: selected[previousShell] });
            const next = candidates.find(candidate => OFFICIAL[candidate.producer].role === "shell");
            const nav = (release: MfRelease) => release.declaration.capabilities.find(cap => cap.id.endsWith(".navigation"))?.major;
            if (nav(next) !== nav(old)) throw new ConflictException("MF_NAVIGATION_CONTRACT_MISMATCH");
        }
        return this.transaction(async tx => {
            const current = await this.view(tx);
            if (current.revision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            const next = Object.fromEntries(Object.entries(current.selected).filter(([key]) => !own(OFFICIAL, key)));
            if (canonical({ ...next, ...versions }) === canonical(current.selected)) return current;
            for (const candidate of candidates) await this.publish(tx, candidate, next);
            const previous = current.revision ? await tx.getRepository(MfSnapshot).findOneOrFail(current.revision) : undefined;
            const legacyRevision = generation === "mosaic"
                ? previousGeneration === "mosaic" ? previous?.event.legacyRevision : previousShell ? expected : undefined
                : undefined;
            return this.snapshot(tx, expected, next, {
                actor, producer: "@official", from: previousShell ? previousGeneration : null, to: generation,
                at: new Date().toISOString(), ...(legacyRevision && { legacyRevision }),
            });
        });
    }

    async select(producer: string, version: string | null, expected: number, actor: string, trusted = false, authorizeFirst?: (tx: EntityManager, owner: string) => Promise<void>) {
        if (typeof producer !== "string" || !ID.test(producer) || !Number.isInteger(expected) || expected < 0 ||
            (version !== null && (typeof version !== "string" || !version || version.length > 100)))
            throw new BadRequestException("MF_EXPECTED_REVISION_OR_VERSION");
        if (own(OFFICIAL, producer) && (!trusted || !version)) throw new ForbiddenException("MF_OFFICIAL_RELEASE_ONLY");
        const before = await this.view();
        if (before.revision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
        if (own(OFFICIAL, producer) && (OFFICIAL[producer].generation !== officialGeneration(before.selected) ||
            !Object.keys(before.selected).some(key => OFFICIAL[key]?.role === "shell")))
            throw new ConflictException("MF_OFFICIAL_SET_REQUIRED");
        const visible = await this.db.getRepository(MfProducer).findOne(producer);
        if (!visible) throw new NotFoundException("MF_PRODUCER_NOT_FOUND");
        if (version !== null) {
            const candidate = await this.db.getRepository(MfRelease).findOne({ producer, version });
            if (!candidate) throw new NotFoundException("MF_RELEASE_NOT_FOUND");
            if (!visible.official && candidate.declaration.targets.node && !mfNodeExtensions())
                throw new ConflictException("MF_NODE_EXTENSIONS_NOT_ENABLED");
            await this.verifyRelease(candidate);
        }
        return this.transaction(async tx => {
            const { revision, selected } = await this.view(tx);
            if (revision !== expected) throw new ConflictException("MF_REVISION_CONFLICT");
            const previous = selected[producer] ?? null;
            if (previous === version) return { revision, selected };
            if (version === null) delete selected[producer];
            else {
                const candidate = await tx.getRepository(MfRelease).findOneOrFail({ producer, version });
                if (!candidate.published) await authorizeFirst?.(tx, visible.owner);
                await this.publish(tx, candidate, selected);
            }
            const baseline = revision ? (await tx.getRepository(MfSnapshot).findOneOrFail(revision)).event.legacyRevision : undefined;
            return this.snapshot(tx, expected, selected, {
                actor, producer, from: previous, to: version, at: new Date().toISOString(),
                ...(baseline && { legacyRevision: baseline }),
            });
        });
    }

    private async assertNoCapabilityConflict(tx: EntityManager, release: MfRelease, selected: Record<string, string>) {
        const ids = new Set(release.declaration.capabilities.map(cap => cap.id));
        const releases = tx.getRepository(MfRelease);
        for (const [producer, version] of Object.entries(selected)) {
            if (producer === release.producer) continue;
            const { declaration } = await releases.findOneOrFail({ producer, version });
            const conflict = declaration.capabilities.find(cap => ids.has(cap.id));
            if (conflict) throw new ConflictException(`MF_ACTIVE_CAPABILITY_CONFLICT: ${conflict.id}`);
        }
    }

    async browse() {
        const head = await this.view();
        const producers = await this.db.getRepository(MfProducer).find({ order: { key: "ASC" } });
        const releases = await this.db.getRepository(MfRelease).find({ order: { producer: "ASC", version: "ASC" } });
        const activeIds = new Map(releases.filter(release => head.selected[release.producer] === release.version)
            .flatMap(release => release.declaration.capabilities.map(cap => [cap.id, release.producer] as const)));
        return { ...head, producers: producers.map(producer => ({
            ...producer, liveVersion: head.selected[producer.key] ?? null,
            releases: releases.filter(release => release.producer === producer.key).map(release => ({
                ...release, loading: "unobserved", status: release.version === head.selected[producer.key] ? "active" : "verified",
                conflicts: release.declaration.capabilities.filter(cap => activeIds.has(cap.id) && activeIds.get(cap.id) !== producer.key).map(cap => cap.id),
            })),
        })) };
    }

    published(target: Target, digest: string) {
        return this.db.getRepository(MfPublishedAsset).findOne({ target, digest });
    }

    async browserProjection(format?: "2" | "3") {
        const { browser } = await this.projections(true, undefined, format !== "3");
        // The navigation build supports both majors. Unversioned documents do not
        // supply a v2 mount and must keep the legacy factory contract.
        const navigation = browser.capabilities["platform.navigation"] as { contractMajor: number } | undefined;
        if (format === undefined && navigation?.contractMajor === 2)
            browser.capabilities["platform.navigation"] = { ...navigation, contractMajor: 1 };
        if (format === "3") return browser;
        const { generation: _generation, ...legacy } = browser;
        return legacy;
    }

    async projections(browserOnly: boolean, seePrivate: (producer: string, capabilityId: string) => boolean = () => false, legacy = false) {
        const head = await this.view();
        const { revision } = head;
        let { selected } = head;
        if (!revision) throw new ServiceUnavailableException("MF_REGISTRY_NOT_INITIALIZED");
        if (legacy && officialGeneration(selected) === "mosaic") {
            const snapshots = this.db.getRepository(MfSnapshot);
            const { event } = await snapshots.findOneOrFail(revision);
            if (!event.legacyRevision) throw new ServiceUnavailableException("MF_LEGACY_PROJECTION_UNAVAILABLE");
            const previous = await snapshots.findOneOrFail(event.legacyRevision);
            // Preserve the old official code, while applying present-day extension selection.
            const currentExtensions = Object.entries(selected).filter(([key]) => !own(OFFICIAL, key));
            const legacyOfficial = Object.entries(previous.selected).filter(([key]) => own(OFFICIAL, key));
            selected = Object.fromEntries([...legacyOfficial, ...currentExtensions]);
        }
        const generation = officialGeneration(selected);
        const browser = { revision, generation, target: "browser" as const, capabilities: {} as Record<string, unknown> };
        const node = { revision, generation, target: "node" as const, capabilities: {} as Record<string, unknown> };
        const origin = new URL(process.env.MOSAIC_API_URL || `http://127.0.0.1:${process.env.PORT || 8084}/api`).origin;
        const releases = this.db.getRepository(MfRelease);
        for (const [producer, version] of Object.entries(selected)) {
            const row = await releases.findOneOrFail({ producer, version });
            const canReadNode = !browserOnly && (own(OFFICIAL, producer) ||
                row.declaration.capabilities.filter(cap => cap.exposes.node).every(cap => seePrivate(producer, cap.id)));
            for (const cap of row.declaration.capabilities) for (const target of TARGETS) {
                if (!cap.exposes[target] || (target === "node" && !canReadNode)) continue;
                const { digest, manifest } = row.declaration.targets[target];
                const entry = target === "browser" ? `/mf/${digest}/${manifest}` : `${origin}/_mosaic/mf/asset/node/${digest}/${manifest}`;
                (target === "browser" ? browser : node).capabilities[cap.id] = { key: cap.id, entry, target, expose: cap.exposes[target],
                    enabled: true, contractMajor: cap.major, producer, version };
            }
        }
        return { browser, node };
    }
}
