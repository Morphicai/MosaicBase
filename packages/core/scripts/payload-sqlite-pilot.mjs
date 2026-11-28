import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, mkdir, open, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const core = dirname(dirname(fileURLToPath(import.meta.url)));
const serve = process.argv.includes("--serve");
const withAdmin = serve && process.argv.includes("--admin");
const adminPort = Number(process.argv.find(arg => arg.startsWith("--admin-port="))?.split("=")[1] ?? 8090);
if (withAdmin && (!Number.isInteger(adminPort) || adminPort < 1024 || adminPort > 65535)) {
    throw new Error("--admin-port must be an integer between 1024 and 65535");
}
const run = await realpath(await mkdtemp(join(tmpdir(), "mosaic-payload-sqlite-")));
const app = join(run, "core");
const platformDb = join(run, "platform.sqlite");
const contentDir = join(run, "content");
const log = join(run, "core.log");
let child;
let childExited;
let admin;
let adminExited;

function secret() { return randomBytes(32).toString("hex"); }

async function start(port, enabled = true, files = { platform: platformDb, content: contentDir }) {
    const handle = await open(log, "a", 0o600);
    child = spawn(process.execPath, [join(app, "dist", "src", "main.js")], {
        cwd: app,
        env: {
            PATH: process.env.PATH, NODE_ENV: "development", SENTRY_DSN: "",
            APP_PORT: String(port), APP_LISTEN_HOST: "127.0.0.1", DATABASE_PROVIDER: "sqlite",
            SQLITE_DATABASE_PATH: files.platform, CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local",
            STORAGE_DATA_DIR: join(run, "media"), MOSAIC_MF_STORE: join(run, "mf"), LOG_DIR: join(run, "logs"),
            ...secrets, ...(enabled ? { MOSAIC_PAYLOAD_SQLITE_PILOT_DIR: files.content } : {}),
        },
        stdio: ["ignore", handle.fd, handle.fd],
    });
    childExited = once(child, "exit");
    await handle.close();
    for (let i = 0; i < 100; i++) {
        if (child.exitCode !== null || child.signalCode !== null) break;
        try {
            if ((await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) })).ok) return;
        } catch {}
        await delay(200);
    }
    throw new Error(`Core did not start; see ${log}`);
}

async function stop() {
    if (admin) {
        if (admin.exitCode === null && admin.signalCode === null) admin.kill("SIGTERM");
        await adminExited;
        admin = undefined;
    }
    if (!child) return;
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    await childExited;
    child = undefined;
}

async function startAdmin(coreApi) {
    const source = join(dirname(core), "mosaic-admin");
    const stage = join(run, "admin");
    const origin = `http://127.0.0.1:${adminPort}`;
    await mkdir(stage);
    for (const name of ["src", "public", "package.json", "tsconfig.json", "next-env.d.ts", "next.config.ts", "postcss.config.mjs"]) {
        await cp(join(source, name), join(stage, name), { recursive: true });
    }
    await symlink(join(source, "node_modules"), join(stage, "node_modules"), "dir");
    const next = createRequire(join(source, "package.json")).resolve("next/dist/bin/next");
    const adminLog = join(run, "admin.log");
    const handle = await open(adminLog, "a", 0o600);
    admin = spawn(process.execPath, [next, "dev", "--webpack", "-H", "127.0.0.1", "-p", String(adminPort)], {
        cwd: stage,
        env: {
            PATH: process.env.PATH, NEXT_TELEMETRY_DISABLED: "1",
            MOSAIC_API_URL: coreApi, MOSAIC_ADMIN_PUBLIC_URL: origin, MOSAIC_ADMIN_PAYLOAD_PILOT: "1",
        },
        stdio: ["ignore", handle.fd, handle.fd],
    });
    adminExited = once(admin, "exit");
    await handle.close();
    for (let i = 0; i < 80; i++) {
        if (admin.exitCode !== null || admin.signalCode !== null) break;
        try {
            const status = await fetch(origin + "/api/setup/status", { signal: AbortSignal.timeout(1500) });
            if (status.ok && (await status.json()).databaseStatus?.connected) return origin;
        } catch {}
        await delay(500);
    }
    throw new Error(`Pilot Admin could not connect to Core on port ${adminPort}; see ${adminLog}`);
}

const secrets = {
    JWT_SECRET: secret(), MOSAIC_PREVIEW_SECRET: secret(), BACKUP_ENCRYPTION_SECRET: secret(),
    AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
};

try {
    await mkdir(app);
    await writeFile(join(app, "package.json"), '{"name":"mosaic-payload-pilot-runtime","private":true,"version":"0.0.0"}');
    await symlink(join(core, "node_modules"), join(app, "node_modules"), "dir");
    const build = spawnSync(process.execPath, [join(core, "node_modules", "typescript", "bin", "tsc"),
        "-p", join(core, "tsconfig.build.json"), "--outDir", join(app, "dist"),
        "--incremental", "false", "--declaration", "false"], { cwd: core, stdio: "inherit" });
    if (build.status !== 0) throw new Error("Pilot Core build failed");
    await cp(join(core, "src", "shared", "config"), join(app, "dist", "shared", "config"), { recursive: true });

    const reservation = createServer().listen(0, "127.0.0.1");
    await once(reservation, "listening");
    const { port } = reservation.address();
    await new Promise(resolve => reservation.close(resolve));
    await start(port);
    const api = `http://127.0.0.1:${port}/api`;
    if (serve) {
        console.log(`Payload SQLite pilot: ${api}/docs\nData and logs: ${run}`);
        if (withAdmin) {
            const origin = await startAdmin(api);
            console.log(`Pilot Admin: ${origin}/site/home-copy\nFirst launch: ${origin}/setup`);
        } else {
            console.log("Use /api/setup/initialize to create a local administrator.");
        }
        const requestStop = () => child?.kill("SIGTERM");
        process.once("SIGINT", requestStop);
        process.once("SIGTERM", requestStop);
        await (adminExited ? Promise.race([childExited, adminExited]) : childExited);
    } else {
        const http = async (method, route, expected, body, auth) => {
            const result = await fetch(api + route, { method, signal: AbortSignal.timeout(10000), headers: {
                ...(auth && { Authorization: auth }), ...(body && { "Content-Type": "application/json" }),
            }, ...(body && { body: JSON.stringify(body) }) });
            const payload = await result.json();
            assert.equal(result.status, expected, `${method} ${route}: ${JSON.stringify({ code: payload.code, msg: payload.msg, error: payload.error })}`);
            return payload.data;
        };
        const editor = "/system/content/home-copy", publicList = "/public/dynamic-content";
        const key = "home.hero.title", text = "由 Payload 提供的首页标题";
        const password = randomBytes(24).toString("base64url");
        const credentials = { account: "pilot-owner", password };
        assert.equal((await http("GET", "/setup/status", 200)).isInitialized, false);
        await http("POST", "/setup/initialize", 201, credentials);
        const token = (await http("POST", "/login", 201, credentials)).accessToken;
        assert.ok(token);
        assert.deepEqual(await http("GET", publicList, 200), { collection: "dynamic-content", items: [], total: 0 });
        await http("PUT", `${editor}/${key}`, 401, { value: text });
        const role = await http("POST", "/role", 201, { name: "pilot-copy-reader" }, token);
        await http("PUT", `/role/${role.id}/perms`, 200, { menuCodes: ["platform:dictionary:read"] }, token);
        const readerCredentials = { account: "pilot-reader", password };
        const reader = await http("POST", "/register", 201, readerCredentials, token);
        await http("PUT", "/user", 200, { id: String(reader.id), roleIds: [String(role.id)] }, token);
        const readerToken = (await http("POST", "/login", 201, readerCredentials)).accessToken;
        assert.deepEqual(await http("GET", editor, 200, undefined, readerToken), []);
        await http("PUT", `${editor}/${key}`, 403, { value: text }, readerToken);
        await http("GET", `${publicList}/${key}`, 404);
        await http("PUT", `${editor}/home.hero.ctaHref`, 400, { value: "/ignored" }, token);
        await http("PUT", `${editor}/${key}`, 400, { value: { html: "unsupported" } }, token);
        await http("PUT", `${publicList}/${key}`, 404, { value: "anonymous write" });
        await http("PUT", `/dictionary/dynamic-content/${key}`, 403, { value: "anonymous write" });
        await http("POST", "/system/dictionary", 409, { collection: "dynamic-content", key, value: "legacy write" }, token);
        assert.deepEqual(await http("PUT", `${editor}/${key}`, 200, { value: text }, token), { key, value: text });
        assert.equal(await http("GET", `${publicList}/${key}`, 200), text);
        assert.deepEqual((await http("GET", publicList, 200)).items, [{ key, value: text, sortOrder: 0 }]);
        const { DynamicContentSDK } = await import("../../client-sdk/src/business/DynamicContentSDK.ts");
        const sdk = () => new DynamicContentSDK({ async get(path) {
            const response = await fetch(api + path, { signal: AbortSignal.timeout(10000) });
            if (!response.ok) throw Object.assign(new Error("SDK read failed"), { status: response.status });
            return response.json();
        } });
        assert.equal(await sdk().getText(key, "fallback"), text);
        assert.equal((await sdk().getBatch([key]))[key].value, text);
        assert.equal(await sdk().getText("home.hero.subtitle", "fallback"), "fallback");
        const localizedCopy = {
            ar: "عنوان الصفحة الرئيسية",
            "ja-JP": "ホームページのタイトル",
            "sr-Latn": "Naslov početne stranice",
        };
        const languages = Object.keys(localizedCopy);
        await http("PUT", `${editor}/${key}?language=ar`, 400, { value: localizedCopy.ar }, token);
        const settings = await http("GET", "/site", 200, undefined, token);
        const saved = await http("PUT", "/site", 200, {
            expectedRevision: settings.revision,
            config: { ...settings.config, enabledLanguages: [...settings.config.enabledLanguages, ...languages] },
        }, token);
        assert.equal(await sdk().withLanguage("ar").getText(key), text, "missing translation uses configured default");
        assert.deepEqual(await http("GET", `${editor}?language=ar`, 200, undefined, token), [], "editor shows exact language");
        for (const [language, value] of Object.entries(localizedCopy)) {
            await http("PUT", `${editor}/${key}?language=${language}`, 200, { value }, token);
            assert.equal(await sdk().withLanguage(language).getText(key), value);
            assert.equal((await sdk().withLanguage(language).getBatch([key]))[key].value, value);
        }
        const disabled = await http("PUT", "/site", 200, {
            expectedRevision: saved.revision,
            config: { ...saved.config, enabledLanguages: saved.config.enabledLanguages.filter(language => language !== "ar") },
        }, token);
        await http("GET", `${publicList}/${key}?language=ar`, 400);
        await http("PUT", "/site", 200, { expectedRevision: disabled.revision, config: saved.config }, token);
        assert.equal(await sdk().withLanguage("ar").getText(key), localizedCopy.ar);
        assert.equal(await sdk().getText(key), text, "translated writes did not overwrite the default language");
        const changed = "已更新的首页标题";
        await http("PUT", `${editor}/${key}`, 200, { value: changed }, token);

        await stop();
        assert.ok((await stat(join(contentDir, "payload.sqlite"))).size > 0);
        const load = createRequire(join(app, "package.json"));
        const { sqliteAdapter } = load("@payloadcms/db-sqlite");
        const adapter = sqliteAdapter({ client: { url: ":memory:" } }).init({ payload: {} });
        assert.equal(await adapter.beginTransaction(), null, "Default Payload adapter does not start a multi-operation transaction");
        const Database = load("better-sqlite3");
        const platform = new Database(platformDb, { readonly: true });
        const restored = { platform: join(run, "restore", "platform.sqlite"), content: join(run, "restore", "content") };
        await mkdir(restored.content, { recursive: true });
        try {
            assert.equal(platform.prepare("select count(*) as n from op_sys_dictionary where collection = ?").get("dynamic-content").n, 0);
            await platform.backup(restored.platform);
        } finally { platform.close(); }
        const content = new Database(join(contentDir, "payload.sqlite"), { readonly: true });
        try { await content.backup(join(restored.content, "payload.sqlite")); }
        finally { content.close(); }
        await start(port);
        assert.equal(await sdk().getText(key), changed);
        for (const [language, value] of Object.entries(localizedCopy)) assert.equal(await sdk().withLanguage(language).getText(key), value);
        const restartedToken = (await http("POST", "/login", 201, credentials)).accessToken;
        await http("DELETE", `${editor}/${key}`, 200, undefined, restartedToken);
        assert.equal(await sdk().getText(key, "fallback"), "fallback");
        await stop();

        await start(port, true, restored);
        const recoveredToken = (await http("POST", "/login", 201, credentials)).accessToken;
        assert.equal((await http("GET", "/setup/status", 200)).isInitialized, true);
        assert.equal(await sdk().getText(key), changed);
        for (const [language, value] of Object.entries(localizedCopy)) assert.equal(await sdk().withLanguage(language).getText(key), value);
        await http("GET", editor, 200, undefined, recoveredToken);
        await stop();
        console.log("PASS: cold paired SQLite backup restored into new files with administrator, content and translations");

        await start(port, false);
        const offToken = (await http("POST", "/login", 201, credentials)).accessToken;
        await http("GET", editor, 404, undefined, offToken);
        await http("GET", publicList, 404);
        console.log("PASS: compiled Core + Payload SQLite, real role checks, SDK CRUD, runtime ar/ja-JP/sr-Latn, fallback, language disable/reenable, restart persistence, no dual write");
    }
    await stop();
    if (!serve) await rm(run, { recursive: true, force: true });
} catch (error) {
    await stop();
    const logTail = (await readFile(log, "utf8").catch(() => "")).split("\n").slice(-18).join("\n");
    console.error(error.message);
    if (logTail) console.error(logTail);
    console.error(`Pilot diagnostics retained in ${run}`);
    process.exitCode = 1;
}
