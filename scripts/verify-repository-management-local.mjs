import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, createWriteStream, existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { createDeliveryFixture, reservePort, syntheticSecret } from "./lib/application-delivery-fixture.mjs";
import { deploymentMcpAcceptance } from "./lib/deployment-mcp-acceptance.mjs";

// All processes, databases, secrets and suppliers belong to this disposable loopback run.
// Core and the provider are built from the current source into the temporary directory.
// Admin and Portal use existing production builds. No user environment or .env is passed.
// Portal runs in this process; remove inherited service/proxy configuration there too.
for (const key of Object.keys(process.env)) if (key !== "PATH" && key !== "TMPDIR") delete process.env[key];
const root = resolve(import.meta.dirname, "..");
const coreSource = join(root, "packages/core");
const providerSource = join(root, "packages/repository-provider");
const adminSource = join(root, "packages/mosaic-admin");
const requireCore = createRequire(join(coreSource, "package.json"));
const run = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-repository-management-")));
const core = join(run, "core");
const provider = join(run, "repository-provider");
const admin = join(run, "admin");
const database = join(run, "core.sqlite");
const cleanEnv = { PATH: process.env.PATH, HOME: run, TMPDIR: run };
const children = [];
const servers = [];
let fixture;
let client;
let failed = true;
const copy = (from, to) => cpSync(from, to, { recursive: true, filter: path => !basename(path).startsWith(".env") });
const secretKey = () => randomBytes(32).toString("base64");

function linkDependencies(source, destination, providerOverride = false) {
    mkdirSync(destination, { recursive: true });
    for (const entry of readdirSync(source)) {
        if (providerOverride && entry === "@mosaic-base") {
            const target = join(destination, entry);
            mkdirSync(target);
            for (const item of readdirSync(join(source, entry))) {
                symlinkSync(item === "repository-provider" ? provider : realpathSync(join(source, entry, item)), join(target, item), "dir");
            }
        } else {
            symlinkSync(realpathSync(join(source, entry)), join(destination, entry), "dir");
        }
    }
}

function build() {
    for (const path of [
        join(adminSource, ".next/standalone/packages/mosaic-admin/server.js"),
        join(adminSource, ".next/static"),
        join(root, "packages/portal/dist/server.js"),
    ]) if (!existsSync(path)) throw new Error("Required Admin/Portal production build missing: " + path);
    mkdirSync(provider);
    for (const item of ["src", "package.json", "tsconfig.json"]) copy(join(providerSource, item), join(provider, item));
    linkDependencies(join(providerSource, "node_modules"), join(provider, "node_modules"));
    execFileSync(process.execPath, [requireCore.resolve("typescript/bin/tsc"), "-p", "tsconfig.json"], { cwd: provider, env: cleanEnv, stdio: "inherit" });

    mkdirSync(core);
    for (const item of ["src", "scripts", "package.json", "tsconfig.json", "tsconfig.build.json", "nest-cli.json"])
        copy(join(coreSource, item), join(core, item));
    linkDependencies(join(coreSource, "node_modules"), join(core, "node_modules"), true);
    execFileSync(process.execPath, [requireCore.resolve("@nestjs/cli/bin/nest.js"), "build"], { cwd: core, env: cleanEnv, stdio: "inherit" });
    execFileSync(process.execPath, ["scripts/copy-config-assets.mjs"], { cwd: core, env: cleanEnv, stdio: "inherit" });
    if (!existsSync(join(core, "dist/src/system/mcp/repository-management-mcp.service.js")))
        throw new Error("Current Core build lacks repository management MCP service");
    copy(join(adminSource, ".next/standalone"), admin);
    copy(join(adminSource, ".next/static"), join(admin, "packages/mosaic-admin/.next/static"));
}

function start(script, cwd, variables, name) {
    const log = createWriteStream(join(run, name + ".log"), { mode: 0o600 });
    const child = spawn(process.execPath, [script], { cwd, env: { ...cleanEnv, ...variables }, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.once("close", () => log.end());
    return child;
}

async function ready(url, child, name) {
    for (let i = 0; i < 160; i++) {
        if (child.exitCode !== null || child.signalCode !== null) throw new Error(name + " exited during startup");
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
            await response.body?.cancel();
            if (response.ok) return;
        } catch { /* retry */ }
        await delay(250);
    }
    throw new Error(name + " did not become ready");
}

function parse(result, name) {
    if (result.isError) throw new Error(name + " failed: " + (result.structuredContent?.failureCode ?? "unknown"));
    const text = result.content?.[0]?.text;
    if (typeof text !== "string") throw new Error(name + " returned no JSON text");
    return JSON.parse(text);
}

async function main() {
    console.log("Building current provider and Core in a temporary directory...");
    build();
    fixture = createDeliveryFixture({ coolifyToken: syntheticSecret(), forgeToken: syntheticSecret() });
    const corePort = await reservePort();
    const adminPort = await reservePort();
    const portalPort = await reservePort();
    const api = "http://127.0.0.1:" + corePort + "/api";
    const adminOrigin = "http://127.0.0.1:" + adminPort;
    const portalOrigin = "http://127.0.0.1:" + portalPort;
    const internal = syntheticSecret();
    const coreChild = start("dist/src/main.js", core, {
        NODE_ENV: "development", NODE_PATH: join(root, "node_modules"), MOSAIC_ADMIN_PUBLIC_URL: adminOrigin,
        APP_PORT: String(corePort), APP_LISTEN_HOST: "127.0.0.1", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: database,
        DB_SYNCHRONIZE: "false", DB_LOGGING: "false", CACHE_PROVIDER: "memory", AUTH_STATE_PROVIDER: "database",
        STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: join(run, "media"), LOG_DIR: join(run, "logs"), UPLOAD_TEMP_PATH: join(run, "uploads"),
        JWT_SECRET: secretKey(), CLIENT_USER_JWT_SECRET: secretKey(), CRYPTO_SECRET: secretKey(),
        SERVICE_TOKEN_SECRET: secretKey(), AUTH_SECRET_ENCRYPTION_KEY: secretKey(), AUTH_IDENTIFIER_LOOKUP_KEY: secretKey(),
        MOSAIC_PREVIEW_SECRET: secretKey(), MOSAIC_INTERNAL_CALL_SECRET: internal, BACKUP_ENABLED: "false", TEST_MODE: "false",
        MOSAIC_PORTAL_PUBLIC_URL: portalOrigin, MOSAIC_API_URL: api, SITE_PUBLIC_URL: portalOrigin,
        REMOTE_ENDPOINT_DEVELOPMENT_HTTP: "true",
    }, "core");
    const adminChild = start("server.js", join(admin, "packages/mosaic-admin"), {
        NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(adminPort), MOSAIC_API_URL: api,
        MOSAIC_ADMIN_PUBLIC_URL: adminOrigin, MOSAIC_PORTAL_PUBLIC_URL: portalOrigin,
    }, "admin");
    await Promise.all([ready(api + "/setup/status", coreChild, "Core"), ready(adminOrigin + "/api/setup/status", adminChild, "Admin")]);

    const { createPortal } = await import("../packages/portal/dist/server.js");
    const portal = createPortal({ apiBaseUrl: api, zoneTtlMs: 0, directoryHeaders: { "X-Mosaic-Internal-Secret": internal },
        render(_request, response) { response.end("fixture"); } });
    servers.push(portal);
    portal.listen(portalPort, "127.0.0.1");
    await once(portal, "listening");

    const account = "fixture_admin";
    const password = randomBytes(20).toString("hex") + "-Aa!";
    let session = "";
    async function adminJson(path, body, authenticated = true) {
        const response = await fetch(adminOrigin + "/api/" + path, {
            method: "POST", redirect: "manual", signal: AbortSignal.timeout(30_000),
            headers: { "content-type": "application/json", origin: adminOrigin, ...(authenticated ? { cookie: session } : {}) },
            body: JSON.stringify(body),
        });
        if (!response.ok) throw new Error("Admin " + path + " returned " + response.status);
        if (path === "session") {
            session = response.headers.getSetCookie().map(value => value.split(";")[0]).find(value => value.startsWith("mosaic_admin_session="));
            assert(session);
        }
        return response.json();
    }
    assert.equal((await adminJson("setup", { account, password, siteName: "Fixture", fullName: "Fixture owner" }, false)).ok, true);
    assert.equal((await adminJson("session", { account, password }, false)).ok, true);
    const SQLite = requireCore("better-sqlite3");
    const db = new SQLite(database, { readonly: true });
    const userId = String(db.prepare("SELECT id FROM op_sys_user WHERE account = ?").get(account).id);
    db.close();
    const connection = await adminJson("deploy/repositories/connections", {
        name: "fixture-forge", provider: "gitea", baseUrl: await fixture.forgeOrigin,
        credentialToken: fixture.forgeToken, namespaces: ["fixture-org"], operatorIds: [userId],
    });
    const repository = await adminJson("deploy/repositories/connections/" + connection.id + "/bind", { remoteId: "101" });

    const remembered = [password, fixture.forgeToken, fixture.coolifyToken, internal];
    const acceptance = deploymentMcpAcceptance({ portal: portalOrigin, admin: adminOrigin, account, password,
        clientName: "repository-management-fixture", remember: value => { if (value) remembered.push(value); } });
    await acceptance.login();
    client = await acceptance.connect(["platform:deploy:bootstrap", "platform:deploy:read", "platform:deploy:write"]);
    async function call(name, args) {
        const raw = await client.callTool({ name, arguments: args });
        const serialized = JSON.stringify(raw);
        for (const secret of remembered) assert(!serialized.includes(secret), name + " leaked a synthetic secret");
        assert(!/secretRef|credentialRef|credentialToken|accessToken|privateKey/i.test(serialized), name + " exposed a credential field");
        return parse(raw, name);
    }

    const detail = await call("deploy_get_repository_connection", { connectionId: connection.id });
    assert.equal(detail.connectionId, connection.id);
    assert.equal(detail.provider, "gitea");
    assert.equal(detail.state, "READY");
    assert.equal(detail.repositoryCount, 1);
    assert(detail.repositories.some(row => row.repositoryId === repository.id));
    assert(detail.namespaces.some(row => row.path === "fixture-org"));
    console.log("PASS connection detail: scope, linked repository and secret redaction");

    const probeArgs = { commandId: randomUUID(), connectionId: connection.id, action: "probe" };
    const probeBefore = fixture.fixture.requestLog.length;
    const probe = await call("deploy_manage_repository_connection", probeArgs);
    const probeAfter = fixture.fixture.requestLog.length;
    assert.equal(probe.replayed, false);
    assert.equal(probe.action, "probe");
    assert(probeAfter > probeBefore, "probe must reach fake Provider");
    const probeReplay = await call("deploy_manage_repository_connection", probeArgs);
    assert.equal(probeReplay.replayed, true);
    assert.deepEqual({ ...probeReplay, replayed: false }, probe);
    assert.equal(fixture.fixture.requestLog.length, probeAfter, "probe replay must not contact Provider");
    console.log("PASS connection probe and replay: real HTTP then zero replay requests");

    const updateArgs = { commandId: randomUUID(), repositoryId: repository.id, action: "update",
        input: { description: "updated by isolated MCP acceptance" } };
    const patches = () => fixture.fixture.requestLog.filter(row => row.supplier === "forge" && row.method === "PATCH"
        && row.path === "/api/v1/repos/fixture-org/delivery-fixture").length;
    assert.equal(patches(), 0);
    const updated = await call("deploy_manage_repository", updateArgs);
    assert.equal(updated.replayed, false);
    assert.equal(updated.repository.description, updateArgs.input.description);
    assert.equal(fixture.repository.description, updateArgs.input.description);
    assert.equal(patches(), 1);
    const requestCount = fixture.fixture.requestLog.length;
    const replay = await call("deploy_manage_repository", updateArgs);
    assert.equal(replay.replayed, true);
    assert.deepEqual({ ...replay, replayed: false }, updated);
    assert.equal(patches(), 1, "same command must write to Provider exactly once");
    assert.equal(fixture.fixture.requestLog.length, requestCount, "repository replay must not contact Provider");
    console.log("PASS repository update and replay: fake Provider observed exactly one PATCH");
    console.log("PASS isolated OAuth/MCP acceptance; fake Gitea only, scripted disposable consent");
    failed = false;
}

try {
    await main();
} catch (error) {
    console.error("Acceptance failed: " + (error?.message ?? "unknown error"));
    console.error("Restricted local diagnostics: " + run);
    process.exitCode = 1;
} finally {
    await client?.close().catch(() => undefined);
    for (const server of servers) await new Promise(resolve => server.close(resolve));
    await fixture?.close();
    await Promise.all(children.map(async child => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        child.kill();
        await once(child, "close");
    }));
    if (!failed) rmSync(run, { recursive: true, force: true });
}
