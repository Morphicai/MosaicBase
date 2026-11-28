import assert from "node:assert/strict";
import { fork, spawnSync } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { once } from "node:events";

// Real Core/guards/migrations + an isolated RustFS container. No checkout .env or experience data.
const root = resolve(import.meta.dirname, ".."), requireCore = createRequire(join(root, "packages/core/package.json"));
const { S3Client, CreateBucketCommand, PutObjectCommand } = requireCore("@aws-sdk/client-s3");
const sharp = requireCore("sharp");
const { TEST_ADMIN_ACCOUNT: account, TEST_ADMIN_PASSWORD: password } = requireCore("./dist/src/shared/testing/credentials.js");
const name = `mosaic-storage-management-${process.pid}`, volume = name + "-data";
const accessKeyId = randomBytes(16).toString("hex"), secretAccessKey = randomBytes(32).toString("base64url");
const encryptionKey = randomBytes(32).toString("base64");
const coreData = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-storage-recovery-")));
writeFileSync(join(coreData, ".acceptance-owner"), String(process.pid), { mode: 0o600 });
let core, s3;
const checks = [], pending = new Map();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
function docker(args, options = {}) { const result = spawnSync("docker", args, { encoding: "utf8", ...options }); if (result.error || result.status !== 0) throw new Error(`Storage acceptance Docker ${args[0]} failed`); return result.stdout.trim(); }
function command(action) { return new Promise((yes, no) => { const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); no(new Error("Isolated storage command timed out")); }, 30000); pending.set(id, { yes, no, timer }); core.send({ id, ...action }); }); }
async function check(label, work) { await work(); checks.push(label); console.log("PASS " + label); }
let base, token;
async function api(path, method = "GET", body, auth = token) {
    const response = await fetch(base + path, { method, headers: { ...(auth ? { Authorization: auth.startsWith("Bearer ") ? auth : "Bearer " + auth } : {}), ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(45000) });
    return { response, body: await response.json().catch(() => null) };
}
const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: { r: 40, g: 110, b: 180 } } }).png().toBuffer();
async function upload(accessType = "public", uploadId = randomUUID()) {
    const form = new FormData(); form.set("file", new Blob([image], { type: "image/png" }), "storage-验收.png");
    for (const [key, value] of Object.entries({ accessType, uploadId, business: "storage-acceptance", purpose: "media", needThumbnail: "true" })) form.set(key, value);
    const result = await api("files/upload", "POST", form);
    assert.equal(result.response.status, 200); assert.equal(result.body.code, 200); return result.body.data[0];
}

async function startCore(endpoint) {
    const port = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Isolated Core startup timed out")), 60000);
        core = fork(join(root, "examples/shell-consumer/scripts/isolated-core.cjs"), [], {
            cwd: join(root, "packages/core"), stdio: ["ignore", "ignore", "ignore", "ipc"],
            env: { ...process.env, MOSAIC_ACCEPTANCE_DATA_DIR: coreData,
                MOSAIC_STORAGE_LOCAL_ROOTS: JSON.stringify({ default: join(coreData, "media") }),
                MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: encryptionKey, MOSAIC_STORAGE_ALLOWED_ENDPOINTS: JSON.stringify([endpoint]),
            },
        });
        core.on("message", message => {
            if (message.type === "ready") { clearTimeout(timer); resolve(message.port); }
            else if (message.type === "failure") { clearTimeout(timer); reject(new Error("Isolated Core startup failed: " + message.error)); }
            else if (pending.has(message.id)) {
                const item = pending.get(message.id);
                clearTimeout(item.timer);
                pending.delete(message.id);
                message.ok ? item.yes(message.data) : item.no(new Error("Isolated Core command failed"));
            }
        });
        core.once("exit", () => { clearTimeout(timer); reject(new Error("Isolated Core exited during startup")); });
    });
    base = `http://127.0.0.1:${port}/api/`;
}

async function stopCore() {
    if (!core?.connected) return;
    const exited = once(core, "exit");
    try { await command({ action: "stop" }); }
    catch { core.kill("SIGTERM"); }
    await exited;
}
try {
    docker(["volume", "create", volume]);
    docker(["run", "-d", "--name", name, "-e", "RUSTFS_ACCESS_KEY", "-e", "RUSTFS_SECRET_KEY", "-v", volume + ":/data", "-p", "127.0.0.1::9000", "mosaic-base-rustfs:acceptance"], { env: { ...process.env, RUSTFS_ACCESS_KEY: accessKeyId, RUSTFS_SECRET_KEY: secretAccessKey } });
    const port = docker(["port", name, "9000/tcp"]).split(":").at(-1), endpoint = `http://127.0.0.1:${port}`;
    let healthy = false;
    for (let count = 0; count < 100; count++) { try { if ((await fetch(endpoint + "/health", { signal: AbortSignal.timeout(1500) })).ok) { healthy = true; break; } } catch {} await pause(300); }
    assert(healthy, "isolated RustFS must become healthy");
    s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { accessKeyId, secretAccessKey }, requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
    for (const Bucket of ["mosaic-first", "mosaic-first-thumbnails", "mosaic-second"]) await s3.send(new CreateBucketCommand({ Bucket }));
    await startCore(endpoint);
    assert.equal((await api("setup/initialize", "POST", { account, password, siteName: "Storage acceptance" }, null)).response.status, 201);
    token = (await command({ action: "admin-algorithm-fixture" })).accepted;
    let localFile, firstFile, secondFile, privateFile, first, second;
    await check("default Local uploads and exact public/thumbnail byte access work without Redis", async () => {
        localFile = await upload();
        const response = await fetch(new URL(localFile.url + "?provider=untrusted", base));
        assert.equal(response.status, 200); assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(image));
        const thumb = await fetch(new URL(localFile.thumbnail_url, base)); assert.equal(thumb.status, 200); assert.equal(thumb.headers.get("content-type"), "image/jpeg");
    });
    await check("two RustFS connections test exact revisions including separate thumbnail buckets", async () => {
        for (const [key, bucket, thumbnailBucket] of [["first", "mosaic-first", "mosaic-first-thumbnails"], ["second", "mosaic-second", "mosaic-second"]]) {
            const snapshot = (await api("system/storage/configuration")).body.data;
            const result = await api("system/storage/connections", "POST", { key, name: key, provider: "rustfs", locator: { endpoint, region: "us-east-1", bucket, thumbnailBucket, prefix: "" }, runtimeOptions: { forcePathStyle: true }, credentials: { accessKeyId, secretAccessKey }, expectedConfigRevision: snapshot.configRevision });
            assert.equal(result.response.status, 200);
            const created = result.body.data;
            const probe = await api(`system/storage/connections/${created.storageId}/revisions/${created.revisionId}/test`, "POST", {});
            assert.equal(probe.body.data.passed, true);
            if (key === "first") first = created; else second = created;
        }
    });
    async function activate(connection) {
        const snapshot = (await api("system/storage/configuration")).body.data, row = snapshot.connections.find(item => item.storageId === connection.storageId);
        const result = await api("system/storage/configuration/commit", "POST", { expectedConfigRevision: snapshot.configRevision, defaultStorageId: connection.storageId, rules: {}, changes: [{ storageId: connection.storageId, expectedRowRevision: row.rowRevision, state: "enabled", revisionId: connection.revisionId }] });
        assert.equal(result.response.status, 200);
    }
    await check("switching defaults keeps Local and both RustFS image histories readable", async () => {
        await activate(first); firstFile = await upload(); privateFile = await upload("private");
        await activate(second); secondFile = await upload();
        assert.equal(firstFile.storageId, first.storageId); assert.equal(secondFile.storageId, second.storageId);
        for (const file of [localFile, firstFile, secondFile]) { const response = await fetch(new URL(file.url, base)); assert.equal(response.status, 200); assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(image)); }
    });
    await check("identical physical keys in two real RustFS buckets retain different platform identities and bytes", async () => {
        const other = await sharp({ create: { width: 12, height: 8, channels: 3, background: "#d04f38" } }).png().toBuffer(), key = "legacy/same-physical-key-" + randomUUID();
        const sources = [];
        for (const [storage, Bucket, bytes] of [[first, "mosaic-first", image], [second, "mosaic-second", other]]) {
            await s3.send(new PutObjectCommand({ Bucket, Key: key, Body: bytes, ContentType: "image/png" }));
            assert([401, 403].includes((await fetch(`${endpoint}/${Bucket}/${key}`, { redirect: "error" })).status));
            sources.push(await command({ action: "storage-legacy-fixture", storageId: storage.storageId, objectKey: key, bytes: bytes.toString("base64") }));
        }
        const directory = mkdtempSync(join(tmpdir(), "mosaic-storage-multi-map-"));
        try {
            const env = { ...process.env, DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: sources[0].databasePath, STORAGE_DATA_DIR: sources[0].mediaRoot, MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: encryptionKey, MOSAIC_STORAGE_ALLOWED_ENDPOINTS: JSON.stringify([endpoint]) };
            delete env.MOSAIC_STORAGE_LOCAL_ROOTS;
            const cli = (...args) => { const result = spawnSync(process.execPath, [join(root, "packages/core/scripts/storage-inventory.cjs"), ...args], { env, encoding: "utf8" }); assert.equal(result.status, 0); return JSON.parse(result.stdout); };
            const inventory = cli("inventory"), manifest = join(directory, "manifest.json");
            writeFileSync(manifest, JSON.stringify(sources.map(source => ({ fileId: source.fileId, recordFingerprint: inventory.records.find(item => Number(item.fileId) === Number(source.fileId)).recordFingerprint, storageId: source.storageId, ownerKind: "admin", ownerRealm: null, objects: [{ variant: "original", locationKind: "original", fileKey: source.fileKey, objectKey: key, contentType: "image/png", size: source.size, checksum: source.checksum }] }))), { mode: 0o600 });
            assert.deepEqual(cli("apply", manifest, "--apply"), { applied: 2 });
            for (const source of sources) { const response = await fetch(new URL(source.url, base)); assert.equal(response.status, 200); assert.equal(digest(Buffer.from(await response.arrayBuffer())), source.checksum); }
            assert.notEqual(sources[0].checksum, sources[1].checksum);
        } finally { rmSync(directory, { recursive: true, force: true }); }
    });
    await check("private media needs the real owner session and storage configuration needs a separate permission", async () => {
        assert.equal(privateFile.url, "");
        const response = await fetch(new URL(privateFile.contentUrl, base), { headers: { Authorization: token } });
        assert.equal(response.status, 200); assert.match(response.headers.get("cache-control"), /no-store/); assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(image));
        assert.equal((await fetch(new URL(privateFile.contentUrl, base))).status, 401);
        const prepared = await command({ action: "prepare" });
        await command({ action: "permissions", perms: ["platform:file:read", "platform:file:write"] });
        const login = await api("login", "POST", { account: prepared.editorAccount, password }, null);
        assert.equal(login.response.status, 201);
        const editorToken = login.body.data.accessToken;
        assert.equal((await api("system/storage/configuration", "GET", undefined, editorToken)).response.status, 403);
        assert.equal((await api(`files/${privateFile.id}/content`, "GET", undefined, editorToken)).response.status, 403);
        assert.equal((await api(`files/${privateFile.id}/client-content`, "GET", undefined, token)).response.status, 401);
        for (const purpose of ["article-image", "site-brand", "client-media"]) {
            const form = new FormData(); form.set("file", new Blob([image], { type: "image/png" }), "forged.png");
            form.set("business", "forged"); form.set("purpose", purpose); form.set("uploadId", randomUUID());
            assert.equal((await api("files/upload", "POST", form, editorToken)).response.status, 403);
        }
        await command({ action: "permissions", perms: ["platform:storage:read"] });
        assert.equal((await api("system/storage/configuration", "GET", undefined, editorToken)).response.status, 200);
        assert.equal((await api("system/storage/connections", "POST", { key: "unauthorized", name: "Denied", provider: "local", locator: { rootId: "default", prefix: "" }, expectedConfigRevision: 0 }, editorToken)).response.status, 403);
    });
    await check("same upload id returns the same file and the configuration never echoes credentials", async () => {
        const uploadId = randomUUID(), one = await upload("public", uploadId), two = await upload("public", uploadId);
        assert.equal(one.id, two.id);
        const serialized = JSON.stringify((await api("system/storage/configuration")).body);
        for (const value of [accessKeyId, secretAccessKey, "ciphertext", "secretAccessKey"]) assert(!serialized.includes(value));
    });
    await check("storage audit records only safe actor/target/action summaries", async () => {
        const audit = await api("operation-log/list?module=storage&page=1&pageSize=100");
        assert.equal(audit.response.status, 200);
        assert(audit.body.data.list.some(item => item.module === "storage" && item.action === "create"));
        const serialized = JSON.stringify(audit.body);
        for (const value of [accessKeyId, secretAccessKey, "ciphertext", "secretAccessKey"]) assert(!serialized.includes(value));
    });
    await check("new Core process with the same data and key reads non-default RustFS originals and thumbnails", async () => {
        const before = await fetch(new URL(firstFile.thumbnail_url, base));
        assert.equal(before.status, 200);
        const thumbnailDigest = digest(Buffer.from(await before.arrayBuffer()));
        const previousPid = core.pid;
        await stopCore();
        await startCore(endpoint);
        assert.notEqual(core.pid, previousPid);
        token = (await command({ action: "admin-algorithm-fixture" })).accepted;
        const snapshot = (await api("system/storage/configuration")).body.data;
        assert.equal(snapshot.defaultStorageId, second.storageId);
        for (const file of [firstFile, secondFile]) {
            const response = await fetch(new URL(file.url, base));
            assert.equal(response.status, 200);
            assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(image));
        }
        const thumbnail = await fetch(new URL(firstFile.thumbnail_url, base));
        assert.equal(thumbnail.status, 200);
        assert.equal(digest(Buffer.from(await thumbnail.arrayBuffer())), thumbnailDigest);
        const protectedThumbnail = await fetch(new URL(privateFile.thumbnailContentUrl, base), { headers: { Authorization: token } });
        assert.equal(protectedThumbnail.status, 200);
        assert.equal(digest(Buffer.from(await protectedThumbnail.arrayBuffer())), thumbnailDigest);
    });
    await check("disabling a connection requires impact confirmation and rejects previously read image URLs", async () => {
        const snapshot = (await api("system/storage/configuration")).body.data, row = snapshot.connections.find(item => item.storageId === first.storageId);
        const input = { expectedConfigRevision: snapshot.configRevision, defaultStorageId: second.storageId, rules: {}, changes: [{ storageId: first.storageId, expectedRowRevision: row.rowRevision, state: "disabled" }] };
        assert.equal((await api("system/storage/configuration/commit", "POST", input)).response.status, 409);
        input.changes[0].confirmAffectedFiles = row.affectedFiles;
        assert.equal((await api("system/storage/configuration/commit", "POST", input)).response.status, 200);
        assert.equal((await fetch(new URL(firstFile.url, base))).status, 503);
        assert.equal((await fetch(new URL(secondFile.url, base))).status, 200);
    });
    await check("an intentionally empty default survives restart without silently selecting Local", async () => {
        const snapshot = (await api("system/storage/configuration")).body.data;
        assert.equal((await api("system/storage/configuration/commit", "POST", { expectedConfigRevision: snapshot.configRevision, defaultStorageId: null, rules: {}, changes: [] })).response.status, 200);
        await command({ action: "restart" });
        assert.equal((await api("system/storage/configuration")).body.data.defaultStorageId, null);
    });
    await check("read-only CLI inventory and explicit apply preserve a known original URL and actual bytes", async () => {
        const legacy = await command({ action: "storage-legacy-fixture", bytes: image.toString("base64") });
        const directory = mkdtempSync(join(tmpdir(), "mosaic-storage-mapping-"));
        const env = { ...process.env, DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: legacy.databasePath, STORAGE_DATA_DIR: legacy.mediaRoot };
        delete env.MOSAIC_STORAGE_LOCAL_ROOTS;
        const cli = (...args) => { const result = spawnSync(process.execPath, [join(root, "packages/core/scripts/storage-inventory.cjs"), ...args], { encoding: "utf8", env }); assert.equal(result.status, 0, "isolated conversion CLI must pass"); return JSON.parse(result.stdout); };
        try {
            const before = (await api("system/storage/configuration")).body.data;
            assert.equal(before.status, "setup_required");
            const inventory = cli("inventory"), row = inventory.records.find(item => Number(item.fileId) === Number(legacy.fileId));
            assert.equal(inventory.total, 1);
            assert.equal((await api("system/storage/configuration")).body.data.configRevision, before.configRevision);
            const manifest = join(directory, "manifest.json");
            writeFileSync(manifest, JSON.stringify([{ fileId: legacy.fileId, recordFingerprint: row.recordFingerprint, storageId: legacy.storageId, ownerKind: "admin", ownerRealm: null, objects: [{ variant: "original", fileKey: legacy.fileKey, objectKey: legacy.objectKey, locationKind: "original", checksum: legacy.checksum, size: legacy.size, contentType: "image/png" }] }]), { mode: 0o600 });
            assert.deepEqual(cli("apply", manifest, "--apply"), { applied: 1 });
            assert.equal(cli("inventory").total, 0);
            const response = await fetch(new URL(legacy.url, base)); assert.equal(response.status, 200); assert.equal(digest(Buffer.from(await response.arrayBuffer())), digest(image));
            assert.equal((await api("system/storage/configuration")).body.data.status, "ready");
        } finally { rmSync(directory, { recursive: true, force: true }); }
    });
    console.log(JSON.stringify({ passed: true, checks: checks.length, backend: "RustFS 1.0.1 and Local", platform: process.platform, arch: process.arch }));
} finally {
    for (const item of pending.values()) { clearTimeout(item.timer); item.no(new Error("Storage acceptance shutting down")); }
    await stopCore();
    s3?.destroy();
    spawnSync("docker", ["rm", "-fv", name], { stdio: "ignore" });
    spawnSync("docker", ["volume", "rm", volume], { stdio: "ignore" });
    rmSync(coreData, { recursive: true, force: true });
}
