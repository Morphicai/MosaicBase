import { waitForRelease } from "./lib/declaration-acceptance.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createServer as createSocket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createPortal } from "../packages/portal/dist/server.js";
import { buildApplication } from "../packages/app-build/index.mjs";
import { createDiscoveryHandler } from "../packages/app-runtime/server.mjs";

const repo = resolve(import.meta.dirname, "..");
const workspace = await realpath(await mkdtemp(join(tmpdir(), "mosaic-app-declarations-")));
const processes = [];
const listeners = [];
const secrets = ["JWT_SECRET", "CLIENT_USER_JWT_SECRET", "SERVICE_TOKEN_SECRET", "MOSAIC_INTERNAL_CALL_SECRET",
  "AUTH_SECRET_ENCRYPTION_KEY", "AUTH_IDENTIFIER_LOOKUP_KEY", "MOSAIC_PREVIEW_SECRET", "CRYPTO_SECRET"];
const password = randomBytes(20).toString("hex");
const environment = Object.fromEntries(secrets.map(name => [name, randomBytes(32).toString("base64")]));
const logs = [];
const notesId = "app.mosaic-notes.personal";
const notesProducer = "app.mosaic-notes.sdk";
const mfPath = "/.well-known/mosaic-mf/sdk/1.0.0/mf-release.json";
const sha = bytes => createHash("sha256").update(bytes).digest("hex");

async function notesMaterial(instance, kind) {
  const directory = join(instance, "notes");
  await mkdir(directory);
  const notesRoot = join(repo, "examples/application-declarations/notes");
  const manifest = JSON.parse(await readFile(join(notesRoot, ".well-known/mosaic-manifest"), "utf8"));
  const original = JSON.parse(await readFile(join(notesRoot, mfPath), "utf8"));
  const { description, usage, major } = original.capabilities[0];
  const { manifestVersion, mfReleases, ...app } = manifest;
  if (kind === "generated") {
    await writeFile(join(directory, "package.json"), JSON.stringify({ name: "mosaic-notes", type: "module", version: "1.0.0" }));
    const source = await readFile(join(repo, "examples/mosaic-notes/sdk.mjs"), "utf8");
    await writeFile(join(directory, "sdk.mjs"), source
      .replace("import { defineSdk } from '@mosaic-base/app-runtime';", "")
      .replace("export default defineSdk(createSdk);", "export default createSdk;"));
    return (await buildApplication({ root: directory, definition: { ...app,
      sdkPackages: [{ name: "sdk", exports: { personal: { source: "./sdk.mjs", major, description, usage, targets: ["browser", "node"] } } }],
    } })).directory;
  }
  const releaseDir = join(directory, mfPath.replace("/mf-release.json", ""));
  await mkdir(releaseDir, { recursive: true });
  for (const target of ["browser", "node"]) {
    const output = join(releaseDir, target);
    await mkdir(output);
    const dist = join(repo, "examples/mosaic-notes/dist/mosaic", mfPath.replace("/mf-release.json", ""), target);
    const files = {};
    for (const file of (await readdir(dist)).filter(name => name !== "mf-stats.json").sort()) {
      const bytes = await readFile(join(dist, file));
      await writeFile(join(output, file), bytes);
      files[file] = sha(bytes);
    }
    original.targets[target] = { manifest: "mf-manifest.json", digest: sha(JSON.stringify(files)), files };
  }
  await writeFile(join(directory, ".well-known/mosaic-manifest"), JSON.stringify(manifest));
  await writeFile(join(directory, mfPath), JSON.stringify(original));
  return directory;
}

async function bind(server) {
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  listeners.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
async function unusedPort() {
  const socket = createSocket().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  await new Promise(done => socket.close(done));
  return port;
}
async function wait(url, child) {
  for (let n = 0; n < 120; n++) {
    if (child.exitCode != null) throw new Error("Core shut down before readiness");
    if (await fetch(url, { signal: AbortSignal.timeout(500) }).then(r => r.ok, () => false)) return;
    await delay(250);
  }
  throw new Error("Core did not become ready");
}

try {
  const unit = join(repo, "packages/core");
  const preloader = join(workspace, "core.cjs");
  await writeFile(preloader, 'const {createRequire}=require("node:module");const r=createRequire(' +
    JSON.stringify(join(unit, "package.json")) + ');const m=r("@nestjs/config").ConfigModule;const f=m.forRoot;' +
    'm.forRoot=function(o){return f.call(this,{...o,ignoreEnvFile:true})};r(' + JSON.stringify(join(unit, "dist/src/main.js")) + ');');
  const source = JSON.parse(await readFile(join(repo, "examples/application-declarations/site/.well-known/mosaic-manifest"), "utf8"));
  const { manifestVersion, ...definition } = source;
  const results = [];
  for (const kind of ["handwritten", "generated"]) {
    const instance = await realpath(await mkdtemp(join(workspace, kind + "-")));
    const built = kind === "generated" ? (await buildApplication({ root: instance, definition })).directory
      : join(repo, "examples/application-declarations/site");
    const discover = createDiscoveryHandler({ root: built });
    const provider = createServer(async (req, res) => {
      try {
        const result = await discover(req.url, req.method);
        if (!result) {
          const validRoute = req.url === "/example" || req.url.startsWith("/example/");
          return res.writeHead(validRoute ? 200 : 404).end(validRoute ? "Approved site" : "Unknown");
        }
        return res.writeHead(result.status, result.headers).end(result.body);
      } catch { res.writeHead(500).end(); }
    });
    const origin = await bind(provider);
    const port = await unusedPort();
    const core = `http://127.0.0.1:${port}`;
    const browser = createPortal({ apiBaseUrl: core + "/api", zoneTtlMs: 0,
      directoryHeaders: { "X-Mosaic-Internal-Secret": environment.MOSAIC_INTERNAL_CALL_SECRET },
      render(_req, res) { res.end("Default site"); } });
    const portal = await bind(browser);
    const child = spawn(process.execPath, [preloader], {
      cwd: unit, stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH, HOME: process.env.HOME, ...environment, NODE_ENV: "production",
        APP_PORT: String(port), APP_LISTEN_HOST: "127.0.0.1", DATABASE_PROVIDER: "sqlite",
        SQLITE_DATABASE_PATH: join(instance, "core.sqlite"), DB_SYNCHRONIZE: "false", TEST_MODE: "false",
        AUTH_STATE_PROVIDER: "database", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: join(instance, "media"),
        LOG_DIR: join(instance, "logs"), MOSAIC_MF_STORE: join(instance, "assets"), CACHE_PROVIDER: "memory",
        MOSAIC_MF_WORKSPACE_ROOT: repo, MOSAIC_API_URL: core + "/api", SITE_PUBLIC_URL: portal,
        MOSAIC_MF_EXTENSIONS: "true", MOSAIC_MF_NODE_EXTENSIONS: "true",
        MOSAIC_PORTAL_PUBLIC_URL: portal, AUTH_PUBLIC_ORIGIN: portal, BACKUP_ENABLED: "false",
      },
    });
    processes.push(child);
    for (const stream of [child.stdout, child.stderr]) stream.on("data", chunk => {
      logs.push(String(chunk));
      if (logs.length > 90) logs.shift();
    });
    await wait(core + "/api/setup/status", child);
    let token;
    async function api(path, body, { method = body ? "POST" : "GET", authorization = token, expected } = {}) {
      const res = await fetch(core + "/api/" + path, {
        method, signal: AbortSignal.timeout(7000),
        headers: { ...(authorization && { Authorization: authorization }), ...(body && { "Content-Type": "application/json" }) },
        ...(body && { body: JSON.stringify(body) }),
      });
      const response = await res.json();
      if (expected !== undefined) { assert.equal(res.status, expected, path); return response; }
      assert(res.ok && response.code === 200, `${path}: ${res.status} ${response.msg ?? response.message ?? ""}`);
      return response.data;
    }
    assert.equal((await api("setup/status")).isInitialized, false);
    await api("setup/initialize", { account: "admin", password, siteName: "Declaration acceptance" });
    token = (await api("login", { account: "admin", password })).accessToken;
    if (!token.startsWith("Bearer ")) token = "Bearer " + token;
    const base = "system/application-declarations";
    const [pending, repeated] = await Promise.all([api(base, { origin }), api(base, { origin: origin + "/" })]);
    assert.equal(repeated.serviceId, pending.serviceId);
    assert.deepEqual([pending.created, repeated.created].sort(), [false, true]);
    await api("system/services", { key: "duplicate-demo-site", name: "Duplicate", baseUrl: origin }, { expected: 409 });
    assert.equal(pending.state, "pending");
    assert.deepEqual(pending.activeGrants, []);
    assert.equal(await fetch(portal + "/example/hello").then(r => r.text()), "Default site");
    assert.equal((await fetch(portal + pending.publicPath)).status, 404);
    const active = await api(base + "/demo-site/approve", {
      expectedServiceId: pending.serviceId, expectedRevision: pending.serviceRevision, expectedSourceRevision: pending.sourceRevision,
      expectedDeploymentAttempt: null, expectedFingerprint: pending.candidate.integrationFingerprint, grants: [],
    });
    assert.equal(active.state, "active");
    assert.equal(await fetch(portal + "/example/hello").then(r => r.text()), "Approved site");
    assert.equal((await fetch(portal + "/api/demo-site/unknown")).status, 404);
    const published = await api(base + "/demo-site/publication", {
      expectedServiceId: active.serviceId, expectedRevision: active.serviceRevision, publicEnabled: true,
    });
    await new Promise(done => provider.close(done));
    const description = await fetch(portal + active.publicPath).then(r => r.json());
    assert.equal(description.appKey, "demo-site");
    assert.deepEqual(description.entries, [{ type: "page", path: "/example/*" }]);
    assert.deepEqual(description.browserCapabilities, []);
    assert.equal((await fetch(portal + active.publicPath, { method: "HEAD" })).status, 200);
    assert.equal((await fetch(portal + "/example/.well-known/mosaic-manifest")).status, 404);
    await api(base + "/demo-site/publication", {
      expectedServiceId: published.serviceId, expectedRevision: published.serviceRevision, publicEnabled: false,
    });
    assert.equal((await fetch(portal + active.publicPath)).status, 404);
    const notes = createDiscoveryHandler({ root: await notesMaterial(instance, kind) });
    const noteProvider = createServer(async (req, res) => {
      try {
        const result = await notes(req.url, req.method);
        return result ? res.writeHead(result.status, result.headers).end(result.body) : res.writeHead(404).end();
      } catch { res.writeHead(500).end(); }
    });
    const notesOrigin = await bind(noteProvider);
    const notePending = await api(base, { origin: notesOrigin });
    const decision = {
      expectedServiceId: notePending.serviceId, expectedRevision: notePending.serviceRevision, expectedSourceRevision: notePending.sourceRevision,
      expectedDeploymentAttempt: null, expectedFingerprint: notePending.candidate.integrationFingerprint, grants: ["auth:introspect"],
    };
    const role = await api("role", { name: "Declaration reader" });
    await api(`role/${role.id}/perms`, { menuCodes: ["platform:service:read", "platform:mf:read"] }, { method: "PUT" });
    const readOnly = await api("register", { account: "declaration-reader", password });
    await api("user", { id: String(readOnly.id), roleIds: [String(role.id)] }, { method: "PUT" });
    const readToken = (await api("login", { account: "declaration-reader", password }, { authorization: null })).accessToken;
    const authorization = readToken.startsWith("Bearer ") ? readToken : "Bearer " + readToken;
    assert.equal((await api(base + "/mosaic-notes", undefined, { authorization })).state, "pending");
    await api(base + "/mosaic-notes/approve", decision, { authorization, expected: 403 });
    const beforeMf = await api("system/mf/registry");
    assert.equal(beforeMf.producers.some(item => item.key === notesProducer), false);
    const noteActive = await api(base + "/mosaic-notes/approve", decision);
    const { registry: mf, release } = await waitForRelease(path => api("system/" + path), notesProducer, "1.0.0");
    assert.equal(mf.namespaces.find(row => row.serviceId === noteActive.serviceId).publisherKey, "mosaic-notes");
    await api("system/mf/selection", { producer: notesProducer, version: release.version, expectedRevision: mf.revision }, { authorization, expected: 403 });
    await api("system/mf/selection", { producer: notesProducer, version: release.version, expectedRevision: mf.revision });
    await api(base + "/mosaic-notes/publication", {
      expectedServiceId: noteActive.serviceId, expectedRevision: noteActive.serviceRevision, publicEnabled: true,
    });
    const browserRegistry = await fetch(portal + "/api/public/mf/registry").then(r => r.json());
    const entry = browserRegistry.data.capabilities[notesId].entry;
    assert.equal((await fetch(portal + entry)).status, 200);
    const projection = await fetch(portal + noteActive.publicPath).then(r => r.json());
    assert.deepEqual(projection.browserCapabilities.map(cap => cap.id), [notesId]);
    assert.equal(projection.registryRevision, browserRegistry.data.revision);
    assert.equal((await fetch(portal + mfPath)).status, 404);
    results.push({ description, projection });
    console.log(`PASS ${kind}: fresh Setup, page-only integration, offline publication, and Notes dual-target import and selection`);
  }
  assert.deepEqual(results[0], results[1]);
  console.log("PASS equivalent handwritten and generated application declarations");
} catch (error) {
  let output = logs.join("");
  for (const secret of [password, ...Object.values(environment)]) output = output.replaceAll(secret, "[redacted]");
  console.error(output.slice(-6500));
  throw error;
} finally {
  await Promise.all(processes.map(async child => {
    if (child.exitCode != null || child.signalCode != null) return;
    child.kill();
    await once(child, "exit");
  }));
  for (const server of listeners) {
    server.closeAllConnections();
    if (server.listening) await new Promise(done => server.close(done));
  }
  await rm(workspace, { recursive: true, force: true });
}
