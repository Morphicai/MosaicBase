import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { access, mkdir, readFile as readLocalFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { setTimeout as pause } from "node:timers/promises";

const requireCore = createRequire(new URL("../../package.json", import.meta.url));
const sharp = requireCore("sharp");
const { io } = requireCore("socket.io-client");
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
const rustfsImage = "mosaic-base-rustfs:acceptance";

function request(origin, adminToken) {
    return async (path, { method = "GET", body, token = adminToken, status = 200 } = {}) => {
        const multipart = body instanceof FormData;
        const response = await fetch(origin + path, {
            method, redirect: "error", signal: AbortSignal.timeout(15000),
            headers: {
                ...(token && { Authorization: `Bearer ${token}` }),
                ...(body !== undefined && !multipart && { "Content-Type": "application/json" }),
            },
            ...(body !== undefined && { body: multipart ? body : JSON.stringify(body) }),
        });
        const result = await response.json();
        const description = `${method} ${path}: ${result.message ?? result.msg ?? ""}`;
        if (Array.isArray(status)) assert.ok(status.includes(response.status), description);
        else assert.equal(response.status, status, description);
        if (response.ok) assert.equal(result.code, 200);
        return result.data;
    };
}

function uploadForm(image, uploadId, { purpose = "media", accessType = "public", filename = "payload-media.png" } = {}) {
    const form = new FormData();
    for (const [key, value] of Object.entries({ purpose, uploadId, accessType, business: "payload-media", needThumbnail: "true" })) form.set(key, value);
    form.set("file", new Blob([image], { type: "image/png" }), filename);
    return form;
}

async function readFile(origin, path, { token, status = 200 } = {}) {
    assert.ok(path);
    const response = await fetch(new URL(path, origin), {
        ...(token && { headers: { Authorization: `Bearer ${token}` } }),
        signal: AbortSignal.timeout(10000),
    });
    assert.equal(response.status, status, `Read media ${path}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (status === 200 && token) assert.match(response.headers.get("cache-control"), /no-store/);
    return bytes;
}

function socketResult(socket, event, send) {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            socket.off(event, receive);
            reject(new Error(`Timed out waiting for ${event}`));
        }, 5000);
        function receive(value) {
            clearTimeout(timer);
            resolve(value);
        }
        socket.once(event, receive);
        send();
    });
}

async function checkChunkStaging(origin, call, adminToken, otherToken, image) {
    const socket = io(new URL("/ws", origin).href, {
        transports: ["websocket"], autoConnect: false, reconnection: false, auth: { token: adminToken },
    });
    const unmatched = io(new URL("/ws", origin).href, {
        path: "/pg-media-unmatched", transports: ["websocket"], autoConnect: false, reconnection: false, forceNew: true,
    });
    const chunkSize = Math.ceil(image.length / 2);
    const descriptor = { name: "pg-private-stage.png", hash: digest(image), size: image.length, total: 2, chunkSize };
    const statusPath = "/files/checkFileExisting?" + new URLSearchParams(descriptor);
    const sendChunk = (index, sliceBlob) => socketResult(socket, "file/uploaded", () => socket.emit("file/upload", { ...descriptor, index, sliceBlob }));
    const merge = () => socketResult(socket, "file/success", () => socket.emit("file/merge", descriptor));
    try {
        await socketResult(unmatched, "connect_error", () => unmatched.connect());
        await socketResult(socket, "connect", () => socket.connect());
        assert.deepEqual(await call(statusPath), { type: 0, index: [] });
        assert.equal((await sendChunk(1, image.subarray(0, chunkSize))).success, true);
        assert.deepEqual(await call(statusPath), { type: 1, index: [1] });
        assert.equal((await merge()).success, false);
        assert.equal((await sendChunk(2, image.subarray(chunkSize))).success, true);
        assert.deepEqual(await merge(), { success: true, data: { hash: descriptor.hash }, private: true });
        assert.deepEqual(await call(statusPath), { type: 2, index: [] });
        assert.deepEqual(await call(statusPath, { token: otherToken }), { type: 0, index: [] });
        assert.equal((await call("/files/list?keyword=pg-private-stage.png")).total, 0);
        await readFile(origin, `/api/proxy/file/${descriptor.hash}`, { status: 404 });
    } finally {
        unmatched.close();
        socket.close();
    }
}

async function rejectAndRecoverUpload(origin, call, storageRoot, body) {
    assert.equal(basename(storageRoot), "media");
    assert.match(basename(dirname(storageRoot)), /^mosaic-payload-dual-db-/);
    const block = join(storageRoot, "pg-media-alt", "media");
    await mkdir(dirname(block), { recursive: true });
    await writeFile(block, "owned acceptance fixture", { flag: "wx" });
    try {
        await call("/files/upload", { method: "POST", body, status: 503 });
    } finally {
        await unlink(block);
    }
    const operations = await call("/system/storage/operations?status=pending_cleanup");
    const upload = operations.items.find(item => item.kind === "upload");
    assert.ok(upload, "Failed upload must leave a durable cleanup operation");
    const { list } = await call("/files/list?keyword=pg-content-cover.png");
    assert.equal(list[0].status, "pending");
    assert.equal(String(list[0].id), String(upload.fileId));
    await readFile(origin, list[0].url, { status: 409 });
    assert.equal((await call(`/system/storage/operations/${upload.operationId}/retry`, { method: "POST", body: {} })).complete, true);
    const { total } = await call("/files/list?keyword=pg-content-cover.png");
    assert.equal(total, 0);
    return upload;
}

async function leaveFailedDeletion(origin, call, storageRoot, image) {
    const filename = "pg-media-delete-recovery.png";
    const [file] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), { filename }) });
    const { items } = await call("/system/storage/operations?status=complete");
    const upload = items.find(item => item.kind === "upload" && String(item.fileId) === String(file.id));
    assert.match(upload?.operationId, /^[a-f0-9-]{36}$/);
    const directory = join(storageRoot, "media", upload.operationId);
    const originalPath = join(directory, "original");
    const savedPath = join(directory, "held-original");
    assert.equal(digest(await readLocalFile(originalPath)), digest(image));
    // An object path occupied by a directory makes Local's unlink fail even when the test runs as root.
    // Keep the obstruction in place until restart so a scheduled retry cannot finish prematurely.
    await rename(originalPath, savedPath);
    await mkdir(originalPath);
    const operation = await call(`/files/${file.id}`, { method: "DELETE" });
    assert.equal(operation.deleted, false);
    assert.equal(operation.cleanupPending, true);
    assert.equal((await call(`/files/list?keyword=${filename}`)).list[0].status, "deleting");
    await readFile(origin, file.url, { status: 409 });
    return { file, operationId: operation.operationId, originalPath, savedPath, thumbnailPath: join(directory, "thumbnail") };
}

export async function verifyPayloadMedia(origin, adminToken, { storageRoot } = {}) {
    const call = request(origin, adminToken);
    const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: "#174d92" } }).png().toBuffer();
    const config = await call("/system/storage/configuration");
    assert.equal(config.status, "ready");
    const defaultStorageId = config.defaultStorageId;
    assert.ok(defaultStorageId);
    assert.equal(config.connections.find(connection => connection.storageId === defaultStorageId).provider, "local");

    const account = `media-${randomBytes(4).toString("hex")}`;
    const password = randomBytes(25).toString("base64url");
    const role = await call("/role", { method: "POST", body: { name: account }, status: 201 });
    await call(`/role/${role.id}/perms`, { method: "PUT", body: { menuCodes: ["platform:file:read", "platform:file:write"] } });
    const owner = await call("/register", { method: "POST", body: { account, password }, status: 201 });
    await call("/user", { method: "PUT", body: { id: String(owner.id), roleIds: [String(role.id)] } });
    const { accessToken: otherToken } = await call("/login", { method: "POST", body: { account, password }, token: null, status: 201 });

    const alternate = await call("/system/storage/connections", { method: "POST", body: {
        key: "pg-media-alternate", name: "Alternate local", provider: "local",
        locator: { rootId: "default", prefix: "pg-media-alt" }, expectedConfigRevision: config.configRevision,
    } });
    const probe = await call(`/system/storage/connections/${alternate.storageId}/revisions/${alternate.revisionId}/test`, { method: "POST", body: {} });
    assert.equal(probe.passed, true);
    const latest = await call("/system/storage/configuration");
    const row = latest.connections.find(connection => connection.storageId === alternate.storageId);
    const setRouting = rules => call("/system/storage/configuration/commit", { method: "POST", body: {
        expectedConfigRevision: latest.configRevision, defaultStorageId, rules,
        changes: [{ storageId: alternate.storageId, expectedRowRevision: row.rowRevision, revisionId: alternate.revisionId, state: "enabled" }],
    } });
    const active = await setRouting({ "article-image": alternate.storageId });

    const uploadId = randomUUID();
    const uploadOptions = { purpose: "article-image", filename: "pg-content-cover.png" };
    const failedUpload = storageRoot ? await rejectAndRecoverUpload(origin, call, storageRoot, uploadForm(image, uploadId, uploadOptions)) : undefined;
    const [cover] = await call("/files/upload", { method: "POST", body: uploadForm(image, uploadId, uploadOptions) });
    assert.equal(cover.storageId, alternate.storageId);
    if (failedUpload) {
        const { items } = await call("/system/storage/operations?status=complete");
        const completed = items.find(item => item.operationId === failedUpload.operationId);
        assert.equal(String(completed.fileId), String(cover.id));
        assert.equal(completed.storageId, failedUpload.storageId);
        assert.equal(completed.revisionId, failedUpload.revisionId);
        console.log("PASS PostgreSQL 媒体上传重试 — 本地写入失败保留 pending 与操作，清理后复用原 uploadId、连接和修订");
    }
    const [repeat] = await call("/files/upload", { method: "POST", body: uploadForm(image, uploadId, uploadOptions) });
    assert.equal(repeat.id, cover.id);
    const [privateFile] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), {
        accessType: "private", filename: "pg-content-private.png",
    }) });
    assert.equal(privateFile.storageId, defaultStorageId);
    assert.equal(privateFile.url, "");
    assert.equal(privateFile.thumbnail_url, "");
    assert.equal((await call("/files/list?keyword=pg-content-private", { token: otherToken })).total, 1);
    await call("/system/storage/configuration/commit", { method: "POST", body: {
        expectedConfigRevision: active.configRevision, defaultStorageId, rules: {}, changes: [],
    } });
    const files = { cover, privateFile, imageDigest: digest(image), otherToken };
    files.thumbnailDigests = await verifyPayloadMediaReadback(origin, adminToken, files);
    console.log("PASS PostgreSQL 媒体上传 — 默认 local 与非默认路由，原图/缩略图，私有所有者，重复 uploadId 和连接切换");

    const [disposable] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), { filename: "pg-media-delete.png" }) });
    assert.equal((await call(`/files/${disposable.id}`, { method: "DELETE" })).deleted, true);
    await readFile(origin, disposable.url, { status: 404 });
    await readFile(origin, disposable.thumbnail_url, { status: 404 });
    await checkChunkStaging(origin, call, adminToken, otherToken, image);
    console.log("PASS PostgreSQL 媒体删除与分片 — 无引用媒体原图和缩略图均删除，WebSocket 合并后仍为私有暂存");
    if (storageRoot) files.deletion = await leaveFailedDeletion(origin, call, storageRoot, image);
    return files;
}

export async function verifyPayloadMediaDeletionRecovery(origin, adminToken, { file, operationId, originalPath, savedPath, thumbnailPath }) {
    const call = request(origin, adminToken);
    const { items } = await call("/system/storage/operations?status=unfinished");
    assert.ok(items.some(item => item.operationId === operationId && item.kind === "delete" && String(item.fileId) === String(file.id)));
    await readFile(origin, file.url, { status: 409 });
    await rmdir(originalPath);
    await rename(savedPath, originalPath);
    await call(`/system/storage/operations/${operationId}/retry`, { method: "POST", body: {}, status: [200, 409] });
    for (let attempt = 0; attempt < 30; attempt++) {
        const { items } = await call("/system/storage/operations?status=complete");
        if (items.some(item => item.operationId === operationId)) break;
        assert.ok(attempt < 29, "Media delete recovery did not complete");
        await pause(100);
    }
    await assert.rejects(access(originalPath), { code: "ENOENT" });
    await assert.rejects(access(thumbnailPath), { code: "ENOENT" });
    await readFile(origin, file.url, { status: 404 });
    await readFile(origin, file.thumbnail_url, { status: 404 });
    console.log("PASS PostgreSQL 媒体删除恢复 — 本地供应商删除失败留下持久操作，重启后沿同一记录重试清除原图和缩略图");
}

export async function verifyPayloadMediaReadback(origin, adminToken, { cover, privateFile, imageDigest, otherToken, thumbnailDigests }) {
    const actualThumbnailDigests = [];
    for (const [original, thumbnail, token] of [[cover.url, cover.thumbnail_url, null], [privateFile.contentUrl, privateFile.thumbnailContentUrl, adminToken]]) {
        assert.equal(digest(await readFile(origin, original, { token })), imageDigest);
        const thumbnailBytes = await readFile(origin, thumbnail, { token });
        assert.equal((await sharp(thumbnailBytes).metadata()).format, "jpeg");
        actualThumbnailDigests.push(digest(thumbnailBytes));
    }
    for (const path of [privateFile.contentUrl, privateFile.thumbnailContentUrl]) {
        await readFile(origin, path, { status: 401 });
        if (otherToken) await readFile(origin, path, { token: otherToken, status: 403 });
    }
    if (thumbnailDigests) assert.deepEqual(actualThumbnailDigests, thumbnailDigests);
    return actualThumbnailDigests;
}

/** Starts a fresh loopback object store using the repository's optional RustFS image. */
export function createPayloadRustfsFixture(name, docker) {
    const credentials = { accessKeyId: randomBytes(16).toString("hex"), secretAccessKey: randomBytes(32).toString("base64url") };
    let endpoint;
    let started = false;
    return {
        credentials,
        get endpoint() { return endpoint; },
        async start() {
            try { docker(["image", "inspect", rustfsImage]); }
            catch { throw new Error(`Build the local RustFS test image with docker build -f Dockerfile.rustfs -t ${rustfsImage} .`); }
            docker(["run", "--rm", "-d", "--name", name, "--publish", "127.0.0.1::9000",
                "-e", "RUSTFS_ACCESS_KEY", "-e", "RUSTFS_SECRET_KEY", rustfsImage], {
                env: { ...process.env, RUSTFS_ACCESS_KEY: credentials.accessKeyId, RUSTFS_SECRET_KEY: credentials.secretAccessKey },
            });
            started = true;
            const port = Number(/^127\.0\.0\.1:(\d+)$/.exec(docker(["port", name, "9000/tcp"]).toString().trim())?.[1]);
            assert.ok(port, "RustFS must publish only a dynamic loopback port");
            endpoint = `http://127.0.0.1:${port}`;
            for (let attempt = 0; attempt < 100; attempt++) {
                const status = await fetch(`${endpoint}/health`, { signal: AbortSignal.timeout(1500) }).then(async response => {
                    await response.body?.cancel();
                    return response.status;
                }, () => null);
                if (status === 200) break;
                assert.ok(attempt < 99, "Isolated RustFS did not become healthy");
                await pause(200);
            }
            const { S3Client, CreateBucketCommand } = requireCore("@aws-sdk/client-s3");
            // The AWS SDK annotates its credentials object, while Mosaic accepts only wire fields.
            const s3 = new S3Client({ endpoint, region: "us-east-1", forcePathStyle: true, credentials: { ...credentials },
                requestChecksumCalculation: "WHEN_REQUIRED", responseChecksumValidation: "WHEN_REQUIRED" });
            try {
                for (const Bucket of ["mosaic-media", "mosaic-thumbnails"]) {
                    await s3.send(new CreateBucketCommand({ Bucket }), { abortSignal: AbortSignal.timeout(10000) });
                }
            } finally { s3.destroy(); }
        },
        stop() {
            if (started) docker(["stop", "-t", "3", name]);
        },
    };
}

export async function verifyPayloadRemoteMedia(origin, adminToken, fixture, createContentClient, otherToken) {
    const call = request(origin, adminToken);
    const { endpoint, credentials } = fixture;
    const config = await call("/system/storage/configuration");
    const connection = await call("/system/storage/connections", { method: "POST", body: {
        key: "pg-rustfs", name: "PostgreSQL RustFS", provider: "rustfs", credentials,
        locator: { endpoint, region: "us-east-1", bucket: "mosaic-media", thumbnailBucket: "mosaic-thumbnails", prefix: "" },
        runtimeOptions: { forcePathStyle: true }, expectedConfigRevision: config.configRevision,
    } });
    const candidate = await call(`/system/storage/connections/${connection.storageId}/revisions/${connection.revisionId}/test`, { method: "POST", body: {} });
    assert.equal(candidate.passed, true);
    const current = await call("/system/storage/configuration");
    const row = current.connections.find(item => item.storageId === connection.storageId);
    assert.equal(row.revisions[0].credentialsConfigured, true);
    const enabled = await call("/system/storage/configuration/commit", { method: "POST", body: {
        expectedConfigRevision: current.configRevision, defaultStorageId: current.defaultStorageId,
        rules: { ...current.rules, media: connection.storageId },
        changes: [{ storageId: connection.storageId, expectedRowRevision: row.rowRevision, revisionId: connection.revisionId, state: "enabled" }],
    } });
    const image = await sharp({ create: { width: 12, height: 8, channels: 3, background: "#2d80a1" } }).png().toBuffer();
    const [cover] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), { filename: "pg-rustfs-cover.png" }) });
    const [privateFile] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), { accessType: "private", filename: "pg-rustfs-private.png" }) });
    assert.equal(cover.storageId, connection.storageId);
    assert.equal(privateFile.storageId, connection.storageId);
    const files = { cover, privateFile, imageDigest: digest(image), otherToken };

    await call("/system/storage/configuration/commit", { method: "POST", body: {
        expectedConfigRevision: enabled.configRevision, defaultStorageId: config.defaultStorageId, rules: config.rules, changes: [],
    } });
    files.thumbnailDigests = await verifyPayloadMediaReadback(origin, adminToken, files);
    const content = createContentClient();
    await content.connect();
    try {
        const { rows } = await content.query(`SELECT ciphertext, iv, tag, "keyVersion" AS version
            FROM op_storage_credential WHERE "storageId" = $1`, [connection.storageId]);
        assert.equal(rows.length, 1);
        assert.equal(rows[0].version, 1);
        assert.equal(Buffer.from(rows[0].iv, "base64").length, 12);
        assert.equal(Buffer.from(rows[0].tag, "base64").length, 16);
        for (const secret of Object.values(credentials)) {
            assert.equal(JSON.stringify(rows).includes(secret), false, "A storage credential was stored in cleartext");
            for (const response of [connection, candidate, current, enabled]) {
                assert.equal(JSON.stringify(response).includes(secret), false, "A storage credential leaked from the configuration response");
            }
        }
    } finally {
        await content.end();
    }
    console.log("PASS PostgreSQL 媒体凭据与 RustFS — 凭据加密落库，配置响应没有明文，分别读回原图与缩略图");
    return files;
}

async function waitForMediaGate(connection, kind) {
    const search = kind === "article" ? "select id from op_storage_policy%" : "update \"op_storage_policy\"%";
    for (let attempt = 0; attempt < 50; attempt++) {
        await connection.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await connection.query(`SELECT pid FROM pg_stat_activity
            WHERE datname = current_database() AND pid != pg_backend_pid() AND wait_event_type = 'Lock'
                AND lower(ltrim(query)) LIKE $1`, [search]);
        if (rows.length) return;
        await pause(60);
    }
    throw new Error(`${kind} request did not wait on the media policy lock`);
}

/** Run both lock orders against the real article and files routes, using a third connection as a barrier. */
export async function verifyPayloadMediaReferenceRaces(origin, adminToken, createContentClient) {
    const call = request(origin, adminToken);
    const category = await call("/category", { method: "POST", status: 201, body: { name: "Media publication races", code: "pg-media-races" } });
    const site = await call("/site");
    const image = await sharp({ create: { width: 14, height: 11, channels: 3, background: "#652471" } }).png().toBuffer();
    for (const articleFirst of [true, false]) {
        const slug = articleFirst ? "pg-media-reference-first" : "pg-media-delete-first";
        const [file] = await call("/files/upload", { method: "POST", body: uploadForm(image, randomUUID(), { filename: `${slug}.png` }) });
        const create = () => call("/article", { method: "POST", status: articleFirst ? 201 : 400, body: {
            commandId: randomUUID(), title: slug, slug, categoryId: Number(category.id), language: site.config.defaultLanguage,
            content: `<p><img src="${file.url}" alt="Cover"></p>`, coverImages: [file.url],
        } });
        const remove = () => call(`/files/${file.id}`, { method: "DELETE", status: articleFirst ? 409 : 200 });
        const barrier = createContentClient();
        const requests = [];
        const start = task => {
            const outcome = task();
            outcome.catch(() => {});
            requests.push(outcome);
        };
        await barrier.connect();
        try {
            await barrier.query("BEGIN");
            await barrier.query("SELECT id FROM op_storage_policy WHERE id = 'main' FOR UPDATE");
            start(articleFirst ? create : remove);
            await waitForMediaGate(barrier, articleFirst ? "article" : "delete");
            start(articleFirst ? remove : create);
            await waitForMediaGate(barrier, articleFirst ? "delete" : "article");
        } finally {
            await barrier.query("ROLLBACK").finally(() => barrier.end());
        }
        const [first] = await Promise.all(requests);
        if (articleFirst) {
            assert.equal(digest(await readFile(origin, file.url)), digest(image));
            const published = await call(`/article/${first.id}/publish`, { method: "POST", status: 201, body: {
                commandId: randomUUID(), expectedRevision: first.editRevision, versionId: first.versionId,
            } });
            assert.equal(published.status, "published");
        } else {
            assert.equal(first.deleted, true);
            await readFile(origin, file.url, { status: 404 });
            assert.equal((await call(`/article?keyword=${slug}`)).items.some(item => item.slug === slug), false);
        }
    }
    console.log("PASS PostgreSQL 媒体引用并发 — 两个真实 HTTP 请求在第三连接控制下先后获锁，保存胜出时保护原图，删除胜出时拒绝内容并回滚");
}
