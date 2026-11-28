import { BadRequestException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { canonical, DIGEST, expectedContainer, FILE, record, Target } from "./capability-registry.contract";

export const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export type Bundle = Map<string, Buffer>;
const maxBytes = 24 * 1024 * 1024;
const maxFiles = 512;

export interface VerifiedBundle {
    files: Bundle;
    digest: string;
    exposes: Set<string>;
}

export function verifyBundle(files: Bundle, producer: string, target: Target): VerifiedBundle {
    if (files.size > maxFiles || [...files.values()].reduce((size, value) => size + value.length, 0) > maxBytes ||
        [...files.keys()].some(path => !FILE.test(path))) throw new BadRequestException("MF_INVALID_FILE_SET");
    const manifest = files.get("mf-manifest.json");
    if (!manifest || manifest.length > 1024 * 1024) throw new BadRequestException("MF_MISSING_MANIFEST");
    let value: unknown;
    try { value = JSON.parse(manifest.toString("utf8")); } catch { throw new BadRequestException("MF_INVALID_MANIFEST"); }
    const model = record(value), metadata = record(model.metaData), remote = record(metadata.remoteEntry);
    const container = expectedContainer(producer, target);
    if (model.name !== container || model.id !== container || metadata.globalName !== container || metadata.name !== container ||
        metadata.publicPath !== "auto" || metadata.ssrRemoteEntry != null || metadata.getPublicPath != null ||
        !Array.isArray(model.remotes) || model.remotes.length !== 0 || !Array.isArray(model.exposes) || !Array.isArray(model.shared) ||
        remote.type !== (target === "browser" ? "global" : "commonjs-module")) throw new BadRequestException("MF_INCOMPATIBLE_MANIFEST");
    if (typeof remote.path !== "string" || typeof remote.name !== "string") throw new BadRequestException("MF_INVALID_REMOTE_ENTRY");
    const entry = remote.path ? `${remote.path.replace(/\/$/, "")}/${remote.name}` : remote.name;
    const requiredFile = (path: unknown, suffix: string) => {
        if (typeof path !== "string" || !FILE.test(path) || !path.endsWith(suffix) || !files.has(path))
            throw new BadRequestException("MF_MISSING_OR_INVALID_FILE");
    };
    requiredFile(entry, ".js");
    const exposes = new Set<string>();
    for (const expose of model.exposes) {
        const item = record(expose);
        if (typeof item.path !== "string" || !/^\.\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/.test(item.path) || item.name !== item.path.slice(2))
            throw new BadRequestException("MF_BAD_MANIFEST_EXPORT");
        exposes.add(item.path);
    }
    for (const item of [...model.exposes, ...model.shared]) {
        const assets = record(record(item).assets);
        for (const type of ["js", "css"]) {
            const bucket = record(assets[type]);
            for (const mode of ["sync", "async"]) {
                const entries = bucket[mode];
                if (!Array.isArray(entries)) throw new BadRequestException("MF_INCOMPLETE_MANIFEST");
                for (const path of entries) requiredFile(path, `.${type}`);
            }
        }
    }
    const digest = sha256(canonical(Object.fromEntries([...files].map(([path, bytes]) => [path, sha256(bytes)]))));
    return { files, digest, exposes };
}

export async function readBundle(directory: string, skipStats = false): Promise<Bundle> {
    const files: Bundle = new Map();
    let size = 0;
    async function walk(prefix = "") {
        for (const item of await readdir(join(directory, prefix), { withFileTypes: true })) {
            const path = prefix + item.name;
            if (skipStats && path === "mf-stats.json") continue;
            if (item.isDirectory() && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,159}$/.test(item.name) && prefix.split("/").length <= 6) {
                await walk(path + "/");
            } else {
                if (!item.isFile() || !FILE.test(path) || files.size >= maxFiles) throw new BadRequestException("MF_INVALID_ARTIFACT_PATH");
                const bytes = await readFile(join(directory, path));
                size += bytes.length;
                if (size > maxBytes) throw new BadRequestException("MF_BUNDLE_TOO_LARGE");
                files.set(path, bytes);
            }
        }
    }
    await walk();
    return files;
}

@Injectable()
export class CapabilityArtifacts {
    readonly root = resolve(process.env.MOSAIC_MF_STORE || "data/mf-artifacts");

    directory(target: Target, digest: string) {
        if (!["browser", "node"].includes(target) || !DIGEST.test(digest)) throw new BadRequestException("MF_INVALID_DIGEST");
        return join(this.root, target, digest);
    }

    async install(target: Target, artifact: VerifiedBundle) {
        const destination = this.directory(target, artifact.digest);
        if (await access(destination).then(() => true, () => false)) return;
        const pending = `${destination}.${randomUUID()}.tmp`;
        await mkdir(pending, { recursive: true, mode: 0o700 });
        try {
            for (const [name, bytes] of artifact.files) {
                const path = join(pending, name);
                await mkdir(resolve(path, ".."), { recursive: true, mode: 0o700 });
                await writeFile(path, bytes, { flag: "wx", mode: 0o600 });
            }
            try { await rename(pending, destination); }
            catch (e) { if (!["EEXIST", "ENOTEMPTY"].includes(e?.code)) throw e; }
        } finally { await rm(pending, { recursive: true, force: true }); }
    }

    async verifyInstalled(target: Target, digest: string, producer: string): Promise<VerifiedBundle> {
        try {
            const bundle = verifyBundle(await readBundle(this.directory(target, digest)), producer, target);
            if (bundle.digest === digest) return bundle;
        } catch { /* invalid or missing immutable data */ }
        throw new ServiceUnavailableException("MF_ARTIFACT_MISSING_OR_CORRUPT");
    }
}
