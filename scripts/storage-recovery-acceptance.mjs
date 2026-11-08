import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, realpathSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { once } from "node:events";
import { setTimeout as pause } from "node:timers/promises";

const root = resolve(import.meta.dirname, ".."), requireCore = createRequire(join(root, "packages/optimus-api/package.json"));
const { TEST_ADMIN_ACCOUNT: account, TEST_ADMIN_PASSWORD: password } = requireCore("./dist/src/shared/testing/credentials.js");
const image = await requireCore("sharp")({ create: { width: 8, height: 6, channels: 3, background: "#276bc8" } }).png().toBuffer();
const directory = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-storage-recovery-")));
writeFileSync(join(directory, ".acceptance-owner"), String(process.pid), { mode: 0o600 });
const digest = bytes => createHash("sha256").update(bytes).digest("hex");
let core, base, token, blockResolve;
const pending = new Map(), checks = [];
async function start() {
    const port = await new Promise((yes, no) => {
        const timer = setTimeout(() => no(new Error("Recovery Core startup timed out")), 60000);
        core = fork(join(root, "examples/shell-consumer/scripts/isolated-core.cjs"), [], { cwd: join(root, "packages/optimus-api"), stdio: ["ignore", "ignore", "ignore", "ipc"], env: { ...process.env, MOSAIC_ACCEPTANCE_DATA_DIR: directory } });
        core.on("message", message => {
            if (message.type === "ready") { clearTimeout(timer); yes(message.port); }
            else if (message.type === "failure") { clearTimeout(timer); no(new Error("Recovery Core startup failed: " + message.error)); }
            else if (message.type === "storage-blocked") blockResolve?.();
            else if (pending.has(message.id)) { const item = pending.get(message.id); pending.delete(message.id); clearTimeout(item.timer); message.ok ? item.yes(message.data) : item.no(new Error("Recovery fixture command failed")); }
        });
        core.once("exit", () => { clearTimeout(timer); no(new Error("Recovery Core exited during startup")); });
    });
    base = `http://127.0.0.1:${port}/api/`;
}
function command(action) { return new Promise((yes, no) => { const id = randomUUID(), timer = setTimeout(() => { pending.delete(id); no(new Error("Recovery command timed out")); }, 30000); pending.set(id, { yes, no, timer }); core.send({ id, ...action }); }); }
function blockedOperation() { return new Promise((yes, no) => { const timer = setTimeout(() => no(new Error("Storage fault did not reach the expected I/O boundary")), 30000); blockResolve = () => { clearTimeout(timer); yes(); }; }); }
async function auth() { token = (await command({ action: "admin-algorithm-fixture" })).accepted; }
async function request(path, method = "GET", body) {
    const response = await fetch(base + path, { method, headers: { ...(token ? { Authorization: token } : {}), ...(body && !(body instanceof FormData) ? { "Content-Type": "application/json" } : {}) }, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined, redirect: "error", signal: AbortSignal.timeout(60000) });
    return { response, body: await response.json().catch(() => null) };
}
function form(uploadId, name = "recovery.png") { const result = new FormData(); for (const [key, value] of Object.entries({ uploadId, purpose: "media", business: "recovery", accessType: "public", needThumbnail: "true" })) result.set(key, value); result.set("file", new Blob([image], { type: "image/png" }), name); return result; }
async function check(label, work) { await work(); checks.push(label); console.log("PASS " + label); }
async function kill() { const exited = once(core, "exit"); core.kill("SIGKILL"); await exited; }
async function completed(operationId) { for (let count = 0; count < 100; count++) { if ((await request("system/storage/operations")).body.data.items.find(item => item.operationId === operationId)?.status === "complete") return; await pause(50); } throw new Error("Recovered operation did not finish"); }
try {
    await start();
    assert.equal((await request("setup/initialize", "POST", { account, password, siteName: "Crash recovery" })).response.status, 201);
    await auth();
    const unrelatedResponse = await request("files/upload", "POST", form(randomUUID(), "unrelated.png")); assert.equal(unrelatedResponse.response.status, 200);
    const unrelated = unrelatedResponse.body.data[0], uploadId = randomUUID();
    await command({ action: "storage-block", mode: "upload" });
    let blocked = blockedOperation();
    const interruptedUpload = request("files/upload", "POST", form(uploadId)).then(value => value, () => null);
    await blocked;
    let uploadOperation = (await request("system/storage/operations")).body.data.items.find(item => item.kind === "upload" && item.status === "running");
    assert(uploadOperation);
    await kill(); await interruptedUpload;
    await start(); await auth();
    await check("SIGKILL during thumbnail upload preserves the pending journal and never replays lost request bytes", async () => {
        const found = (await request("system/storage/operations")).body.data.items.find(item => item.operationId === uploadOperation.operationId);
        assert.equal(found.status, "running");
        // Advance only the named test operation's lease; production lease durations are unchanged.
        await command({ action: "storage-expire-lease", operationId: found.operationId });
        const expired = (await request("system/storage/operations")).body.data.items.find(item => item.operationId === found.operationId);
        assert.equal(expired.status, "attention"); assert.equal(expired.errorCode, "UPSTREAM_RESULT_UNKNOWN");
        const list = (await request("files/list?keyword=recovery.png")).body.data.list;
        assert.equal(list.length, 1); assert.equal(list[0].status, "pending");
    });
    let media;
    await check("explicit cleanup and same-id resend remain pinned to the original operation and connection", async () => {
        assert.equal((await request(`system/storage/operations/${uploadOperation.operationId}/retry`, "POST", {})).body.data.complete, true);
        const resend = await request("files/upload", "POST", form(uploadId)); assert.equal(resend.response.status, 200); media = resend.body.data[0];
        const operation = (await request("system/storage/operations")).body.data.items.find(item => item.operationId === uploadOperation.operationId);
        assert.equal(operation.status, "complete"); assert.equal(operation.storageId, uploadOperation.storageId); assert.equal(operation.revisionId, uploadOperation.revisionId);
        const read = await fetch(new URL(media.url, base)); assert.equal(digest(Buffer.from(await read.arrayBuffer())), digest(image));
    });
    await command({ action: "storage-block", mode: "delete" });
    blocked = blockedOperation();
    const interruptedDelete = request(`files/${media.id}`, "DELETE").then(value => value, () => null);
    await blocked;
    const deletion = (await request("system/storage/operations")).body.data.items.find(item => item.kind === "delete" && item.fileId === media.id);
    assert(deletion); await kill(); await interruptedDelete;
    await start(); await auth();
    await check("SIGKILL after original deletion retains thumbnail ownership and resumes the exact deletion list", async () => {
        const waiting = (await request("system/storage/operations")).body.data.items.find(item => item.operationId === deletion.operationId);
        assert.equal(waiting.status, "pending_cleanup");
        const records = (await request("files/list?keyword=recovery.png")).body.data.list;
        assert.equal(records[0].status, "deleting");
        await command({ action: "storage-expire-lease", operationId: deletion.operationId });
        await completed(deletion.operationId);
        assert.equal((await request("system/storage/operations")).body.data.items.find(item => item.operationId === deletion.operationId).status, "complete");
        assert.equal((await request("files/list?keyword=recovery.png")).body.data.total, 0);
        assert.equal((await fetch(new URL(media.url, base))).status, 404);
        const unchanged = await fetch(new URL(unrelated.url, base)); assert.equal(unchanged.status, 200); assert.equal(digest(Buffer.from(await unchanged.arrayBuffer())), digest(image));
    });
    console.log(JSON.stringify({ passed: true, checks: checks.length, processCrashes: 2, database: "isolated SQLite", backend: "Local", platform: process.platform, arch: process.arch, leaseExpiry: "advanced for named test operations only" }));
} finally {
    for (const item of pending.values()) { clearTimeout(item.timer); item.no(new Error("Recovery acceptance shutting down")); }
    if (core?.connected) { try { await command({ action: "stop" }); } catch { core.kill("SIGKILL"); } }
    rmSync(directory, { recursive: true, force: true });
}
