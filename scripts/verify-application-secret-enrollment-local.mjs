import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { cpSync, createWriteStream, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(import.meta.dirname, "..");
const corePackage = join(root, "packages/core");
const adminPackage = join(root, "packages/mosaic-admin");
const requireCore = createRequire(join(corePackage, "package.json"));
const requireAdmin = createRequire(join(adminPackage, "package.json"));
const safeTemp = join(root, ".tmp");
mkdirSync(safeTemp, { recursive: true });
const fixture = mkdtempSync(join(safeTemp, "application-secret-browser-"));
const coreDir = join(fixture, "core");
const adminDir = join(fixture, "admin");
const database = join(fixture, "core.sqlite");
const encryptionKey = () => randomBytes(32).toString("base64");
const env = { PATH: process.env.PATH, TMPDIR: fixture, HOME: fixture };
const children = [];
const copy = (source, destination) => cpSync(source, destination, {
    recursive: true, filter: file => !basename(file).startsWith(".env"),
});

async function port() {
    const server = createServer().listen(0, "127.0.0.1");
    await once(server, "listening");
    const { port } = server.address();
    server.close();
    await once(server, "close");
    return port;
}

function start(script, cwd, variables, name) {
    const log = createWriteStream(join(fixture, name + ".log"), { mode: 0o600 });
    const child = spawn(process.execPath, [script], { cwd, env: { ...env, ...variables }, stdio: ["ignore", "pipe", "pipe"] });
    children.push(child);
    child.stdout.pipe(log, { end: false });
    child.stderr.pipe(log, { end: false });
    child.once("close", () => log.end());
    return child;
}

async function ready(url, child, name) {
    for (let attempt = 0; attempt < 80; attempt++) {
        assert.equal(child.exitCode, null, name + " exited during startup");
        try { if ((await fetch(url, { signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
        await delay(250);
    }
    throw new Error(name + " did not become ready");
}

let browser;
let successful = false;
try {
    copy(join(corePackage, "dist"), join(coreDir, "dist"));
    copy(join(corePackage, "package.json"), join(coreDir, "package.json"));
    symlinkSync(join(corePackage, "node_modules"), join(coreDir, "node_modules"), "dir");
    copy(join(adminPackage, ".next/standalone"), adminDir);
    const nextDir = join(adminDir, "packages/mosaic-admin");
    copy(join(adminPackage, ".next/static"), join(nextDir, ".next/static"));
    const corePort = await port();
    const adminPort = await port();
    const api = `http://127.0.0.1:${corePort}/api`;
    const origin = `http://127.0.0.1:${adminPort}`;
    const core = start("dist/src/main.js", coreDir, {
        NODE_ENV: "development", NODE_PATH: join(root, "node_modules"), MOSAIC_ADMIN_PUBLIC_URL: origin,
        APP_PORT: String(corePort), APP_LISTEN_HOST: "127.0.0.1", DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: database,
        DB_SYNCHRONIZE: "false", DB_LOGGING: "false", CACHE_PROVIDER: "memory", AUTH_STATE_PROVIDER: "database", STORAGE_PROVIDER: "local",
        STORAGE_DATA_DIR: join(fixture, "media"), LOG_DIR: join(fixture, "logs"), UPLOAD_TEMP_PATH: join(fixture, "uploads"),
        JWT_SECRET: encryptionKey(), CLIENT_USER_JWT_SECRET: encryptionKey(), CRYPTO_SECRET: encryptionKey(),
        SERVICE_TOKEN_SECRET: encryptionKey(), AUTH_SECRET_ENCRYPTION_KEY: encryptionKey(), AUTH_IDENTIFIER_LOOKUP_KEY: encryptionKey(),
        MOSAIC_PREVIEW_SECRET: encryptionKey(), BACKUP_ENABLED: "false", TEST_MODE: "false",
    }, "core");
    const admin = start("server.js", nextDir, {
        NODE_ENV: "production", HOSTNAME: "127.0.0.1", PORT: String(adminPort), MOSAIC_API_URL: api, MOSAIC_ADMIN_PUBLIC_URL: origin,
    }, "admin");
    await Promise.all([ready(api + "/setup/status", core, "Core"), ready(origin + "/api/setup/status", admin, "Admin")]);

    const account = "delivery_fixture";
    const password = randomBytes(20).toString("hex") + "-Aa!";
    function request(path, data) {
        return fetch(origin + path, data ? { method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify(data) } : undefined);
    }
    assert.equal((await request("/api/setup", { account, password, siteName: "Delivery fixture", fullName: "Fixture owner" })).status, 200);

    const id = randomUUID();
    const ticket = randomBytes(32).toString("base64url");
    const hash = value => createHash("sha256").update(value).digest("hex");
    const SQLite = requireCore("better-sqlite3");
    const db = new SQLite(database);
    // Seed inputs only. Both servers, Admin login, ticket validation and encrypted write are real.
    const user = db.prepare("SELECT id FROM op_sys_user WHERE account = ?").get(account);
    assert(user);
    const manifest = JSON.stringify({ name: "delivery-fixture", domains: { prod: ["fixture.example.test"] },
        services: [{ key: "web", source: { type: "image", image: "fixture" }, build: { pack: "dockerfile" }, volumes: [] }],
        env: { DEMO_SECRET: { kind: "secret" } } });
    const insert = db.prepare("INSERT INTO op_deployable_app (name, code_source_id, repo_ref, manifest_json, manifest_digest) VALUES (?, ?, ?, ?, ?)");
    const appId = insert.run("delivery-fixture", 1, "fixture", manifest, hash(manifest)).lastInsertRowid;
    db.prepare("INSERT INTO op_application_secret_enrollment (id, ticket_digest, app_id, env_name, env_key, actor_id, manifest_digest, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, hash(ticket), appId, "prod", "DEMO_SECRET", String(user.id), hash(manifest), Date.now() + 600_000);
    db.close();

    const enrollment = origin + "/api/deploy/application-secret-enrollments/" + ticket;
    const value = randomBytes(20).toString("hex");
    if (process.argv.includes("--http")) {
        assert.equal((await fetch(enrollment)).status, 401);
        const login = await request("/api/session", { account, password });
        assert.equal(login.status, 200);
        const cookie = login.headers.getSetCookie().find(item => item.startsWith("mosaic_admin_session="))?.split(";")[0];
        assert(cookie);
        const form = await fetch(enrollment, { headers: { Cookie: cookie } });
        assert.equal(form.status, 200);
        assert.equal(form.headers.get("cache-control"), "no-store");
        const csrf = /name="csrfToken" value="([A-Za-z0-9_-]{43})"/.exec(await form.text())?.[1];
        assert(csrf);
        const submitted = await fetch(enrollment, { method: "POST", redirect: "manual", headers: {
            Cookie: cookie, Origin: origin, "Content-Type": "application/x-www-form-urlencoded",
        }, body: new URLSearchParams({ csrfToken: csrf, credential: value }) });
        assert.equal(submitted.status, 303);
        assert.equal(submitted.headers.get("location"), origin + "/deployments");
    } else {
        const { chromium } = requireAdmin("@playwright/test");
        browser = await chromium.launch({ executablePath: process.env.MOSAIC_FIXTURE_CHROMIUM });
        const context = await browser.newContext();
        assert.equal((await context.request.get(enrollment)).status(), 401);
        assert.equal((await context.request.post(origin + "/api/session", { headers: { Origin: origin }, data: { account, password } })).status(), 200);
        const page = await context.newPage();
        await page.goto(enrollment);
        await page.locator('input[type="password"]').fill(value);
        await Promise.all([page.waitForURL(origin + "/deployments"), page.locator('button[type="submit"]').click()]);
    }

    const saved = new SQLite(database, { readonly: true });
    try {
        assert(saved.prepare("SELECT completed_at FROM op_application_secret_enrollment WHERE id = ?").get(id)?.completed_at);
        const stored = saved.prepare("SELECT encrypted_payload FROM op_secret_value WHERE env = 'prod'").all();
        assert.equal(stored.length, 1);
        assert(!stored[0].encrypted_payload.includes(value));
    } finally { saved.close(); }
    successful = true;
    console.log(process.argv.includes("--http") ? "PASS local Admin BFF HTTP and Core enrollment" : "PASS local independent Chromium session and Core enrollment");
} finally {
    await browser?.close();
    await Promise.all(children.map(async child => {
        if (child.exitCode !== null || child.signalCode !== null) return;
        child.kill();
        await once(child, "close");
    }));
    if (successful) rmSync(fixture, { recursive: true, force: true });
    else console.error("Local fixture diagnostics directory:", fixture);
}
