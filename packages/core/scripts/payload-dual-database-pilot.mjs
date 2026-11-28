// OpenSpec 1.4. Production Core, two logical databases, one disposable PostgreSQL instance.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildPilotCore, coreRoot, freePort } from "./lib/pilot-core-build.mjs";

const VERSION = "3.94.2";
const IMAGE = "postgres:15-alpine@sha256:23799e521dee9265a8b388ecf3bc0f1eaa34b95be67f5a76af4f8f6adb44c720";
const verifyBuiltins = process.argv[2] === "--builtins";
const verifyBlog = verifyBuiltins && process.argv.slice(3).includes("--blog");
const verifyRustfs = verifyBuiltins && process.argv.slice(3).includes("--rustfs");
assert.equal(process.argv.length, 2 + Number(verifyBuiltins) + Number(verifyBlog) + Number(verifyRustfs), "Use --builtins [--blog] [--rustfs]");
assert.equal(process.version, "v22.23.5", "Use the pinned Node version");
const portalPort = verifyBlog ? await freePort() : undefined;

const secret = () => randomBytes(24).toString("hex");
const container = `mosaic-payload-dual-db-${randomBytes(8).toString("hex")}`;
const bootstrap = { user: "postgres", password: secret() };
const platform = { user: "mosaic_platform", password: secret() };
const content = { user: "mosaic_content", password: secret() };
const source = { platform: "mosaic_platform_source", content: "mosaic_content_source" };
const target = { platform: "mosaic_platform_target", content: "mosaic_content_target" };
const admin = { account: "dual-db-owner", password: secret() };
const reader = { account: "dual-db-reader", password: secret() };
const setupName = "Mosaic 验收站";
const key = "home.hero.title";
const value = "Mosaic paired backup fixture";
const publicCopy = `/public/dynamic-content/${key}`;
const localizedCopy = { ar: "نسخة الصفحة الرئيسية", "ja-JP": "ホームページの文案", "sr-Latn": "Tekst naslovne strane" };
const runtimeSecrets = {
    JWT_SECRET: secret(),
    MOSAIC_PREVIEW_SECRET: secret(),
    AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    SERVICE_TOKEN_SECRET: secret(),
    MOSAIC_INTERNAL_CALL_SECRET: secret(),
    MOSAIC_CONTENT_SECRET: secret(),
    ...(verifyRustfs && { MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64") }),
};
const secrets = [bootstrap, platform, content, admin, reader].map(value => value.password).concat(Object.values(runtimeSecrets));
const redact = value => secrets.reduce((message, value) => message.replaceAll(value, "[redacted]"), String(value));
const pass = (check, result) => console.log(`PASS ${check} — ${result}`);
const requireFromCore = createRequire(join(coreRoot, "package.json"));
const { Client } = requireFromCore("pg");
const installedVersion = async name => JSON.parse(await readFile(join(coreRoot, "node_modules", name, "package.json"), "utf8")).version;
const run = await realpath(await mkdtemp(join(tmpdir(), "mosaic-payload-dual-db-")));
const mediaRoot = join(run, "media");
const restoredMediaRoot = join(run, "restored-media");
const children = new Set();
let containerStarted = false;
let core;
let dbPort;
let observer;
let rustfs;

function docker(args, options = {}) {
    const result = spawnSync("docker", args, { timeout: 120000, maxBuffer: 20 * 1024 * 1024, ...options });
    if (result.error || result.status !== 0) {
        throw new Error(`docker ${args[0]} failed: ${redact(result.error?.message ?? result.stderr?.toString().trim())}`);
    }
    return result.stdout;
}

async function prepare() {
    for (const dependency of ["payload", "@payloadcms/db-postgres"]) {
        assert.equal(await installedVersion(dependency), VERSION, `${dependency} version changed; use the locked workspace dependencies`);
    }
    core = await buildPilotCore(run);
}

const client = (role, database) => new Client({ ...role, database, host: "127.0.0.1", port: dbPort,
    connectionTimeoutMillis: 1000, statement_timeout: 10000 });

async function startDatabase() {
    docker(["run", "--rm", "-d", "--name", container, "--publish", "127.0.0.1::5432", "-e", "POSTGRES_PASSWORD", IMAGE],
        { env: { ...process.env, POSTGRES_PASSWORD: bootstrap.password } });
    containerStarted = true;
    dbPort = Number(/^127\.0\.0\.1:(\d+)$/.exec(docker(["port", container, "5432/tcp"]).toString().trim())?.[1]);
    assert.ok(dbPort, "PostgreSQL must publish only a dynamic loopback port");
    for (let attempt = 0; attempt < 45; attempt += 1) {
        const probe = client(bootstrap, "postgres");
        try {
            await probe.connect();
            // The image starts a temporary socket-only server during initialization. The TCP
            // connection above identifies the final server, where host auth uses SCRAM.
            observer = probe;
            break;
        } catch (error) {
            await probe.end().catch(() => {});
            if (attempt === 44) throw error;
            await delay(250);
        }
    }
    assert.equal((await observer.query("show server_version_num")).rows[0].server_version_num, "150020");
    for (const { user, password } of [platform, content]) {
        await observer.query(`CREATE ROLE ${user} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD '${password}'`);
    }
    await observer.query("REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC");
}

async function createPair(pair) {
    for (const [database, role] of [[pair.platform, platform], [pair.content, content]]) {
        await observer.query(`CREATE DATABASE ${database} OWNER ${role.user} TEMPLATE template0`);
        await observer.query(`REVOKE ALL ON DATABASE ${database} FROM PUBLIC`);
    }
}

async function query(role, database, sql) {
    const connection = client(role, database);
    try {
        await connection.connect();
        return (await connection.query(sql)).rows;
    } finally {
        await connection.end();
    }
}

async function assertBoundaries(pair) {
    for (const [role, own, other] of [[platform, pair.platform, pair.content], [content, pair.content, pair.platform]]) {
        assert.deepEqual(await query(role, own, "SELECT current_database() AS db, current_user AS role"), [{ db: own, role: role.user }]);
        await assert.rejects(query(role, other, "SELECT 1"), { code: "42501" });
        await assert.rejects(query(role, own, "CREATE ROLE mosaic_dual_boundary_probe"), { code: "42501" });
    }
}

function waitBounded(task, ms, message) {
    let timer;
    return Promise.race([task, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), ms); })])
        .finally(() => clearTimeout(timer));
}

async function startCore(pair, label, storageKey = runtimeSecrets.MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY) {
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}/api`;
    const output = [];
    const storageCredentials = Object.values(rustfs?.credentials ?? {});
    let storageCredentialLeaked = false;
    const child = spawn(process.execPath, [join(core, "dist", "src", "main.js")], {
        cwd: core,
        stdio: ["ignore", "pipe", "pipe"],
        env: {
            PATH: process.env.PATH, NODE_ENV: "production", SENTRY_DSN: "", BACKUP_ENABLED: "false",
            DATABASE_PROVIDER: "postgresql", DB_SYNCHRONIZE: "false", POSTGRES_HOST: "127.0.0.1", POSTGRES_PORT: String(dbPort),
            POSTGRES_USERNAME: platform.user, POSTGRES_PASSWORD: platform.password, POSTGRES_DATABASE: pair.platform,
            MOSAIC_CONTENT_POSTGRES_URL: `postgres://${content.user}:${content.password}@127.0.0.1:${dbPort}/${pair.content}`,
            CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: pair.platform === target.platform ? restoredMediaRoot : mediaRoot,
            MOSAIC_CHUNK_UPLOAD_DIR: join(run, "chunks"),
            MOSAIC_MF_STORE: join(run, "mf"), LOG_DIR: join(run, "logs"),
            ...(verifyBlog ? { MOSAIC_MF_WORKSPACE_ROOT: resolve(coreRoot, "../.."), MOSAIC_API_URL: origin,
                MOSAIC_PORTAL_PUBLIC_URL: `http://127.0.0.1:${portalPort}` } : {}),
            APP_PORT: String(port), APP_LISTEN_HOST: "127.0.0.1", ...runtimeSecrets,
            ...(rustfs && { MOSAIC_STORAGE_ALLOWED_ENDPOINTS: JSON.stringify([rustfs.endpoint]), MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY: storageKey }),
        },
    });
    children.add(child);
    const exit = once(child, "exit");
    exit.then(() => children.delete(child), () => children.delete(child));
    for (const stream of [child.stdout, child.stderr]) {
        let previousTail = "";
        stream.on("data", chunk => {
            const current = chunk.toString();
            if (storageCredentials.some(secret => (previousTail + current).includes(secret))) storageCredentialLeaked = true;
            previousTail = current.slice(-64);
            output.push(current);
            if (output.length > 90) output.shift();
        });
    }
    const health = () => fetch(`${origin}/health`, {
        headers: { "x-mosaic-internal-secret": runtimeSecrets.MOSAIC_INTERNAL_CALL_SECRET },
        signal: AbortSignal.timeout(1000),
    }).then(async response => { await response.body?.cancel(); return response.status; }, () => null);
    const logs = () => redact(output.join(""));
    return {
        exit, health, logs, origin,
        assertStorageCredentialsRedacted() { assert.equal(storageCredentialLeaked, false, "A storage credential leaked into Core logs"); },
        async ready() {
            for (let attempt = 0; attempt < 160; attempt += 1) {
                if (child.exitCode !== null || child.signalCode !== null) break;
                const status = await health();
                if (status === 200) return;
                assert.equal(status, null, `${label} returned unexpected health status ${status}`);
                await delay(175);
            }
            assert.fail(`${label} failed readiness\n${logs().slice(-8500)}`);
        },
        async stop() {
            child.kill("SIGTERM");
            const [code, signal] = await waitBounded(exit, 10000, `${label} did not shut down`);
            assert.ok(code === 0 || signal === "SIGTERM", `${label} failed shutdown: ${code ?? signal}`);
        },
    };
}

async function request(app, method, route, { token, data, denied } = {}) {
    const response = await fetch(`${app.origin}${route}`, {
        method, signal: AbortSignal.timeout(15000),
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { "Content-Type": "application/json" } : {}) },
        ...(data ? { body: JSON.stringify(data) } : {}),
    });
    const result = await response.json();
    if (denied) {
        assert.equal(response.status, denied, `${method} ${route}`);
    } else {
        assert.ok(response.ok && result.code === 200, `${method} ${route} → HTTP ${response.status} / business ${result.code}: ${redact(result.message ?? result.error ?? "")}`);
    }
    return result.data;
}

async function verifySetupRecovery(fresh) {
    await query(platform, source.platform, `CREATE FUNCTION reject_test_setup_commit() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'TEST_SETUP_COMMIT_INTERRUPTED'; END; $$;
        CREATE CONSTRAINT TRIGGER reject_test_setup_commit AFTER INSERT ON op_sys_user
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_test_setup_commit();`);
    const data = { ...admin, siteName: setupName };
    await request(fresh, "POST", "/setup/initialize", { data, denied: 400 });
    assert.equal((await request(fresh, "GET", "/setup/status")).isInitialized, false);
    const platformPair = await query(platform, source.platform, "SELECT installation_id FROM op_sys_content_pair");
    assert.equal(platformPair.length, 1);
    assert.deepEqual(await query(content, source.content, "SELECT installation_id FROM mosaic_site_policy"), platformPair);
    assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_user WHERE account = 'dual-db-owner'"), [{ n: 0 }]);
    await query(platform, source.platform, "DROP TRIGGER reject_test_setup_commit ON op_sys_user; DROP FUNCTION reject_test_setup_commit();");

    const second = await startCore(source, "concurrent Setup process");
    await second.ready();
    try {
        const submit = app => fetch(`${app.origin}/setup/initialize`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify(data), signal: AbortSignal.timeout(20000),
        });
        const concurrent = await Promise.all([submit(fresh), submit(second)]);
        const outcomes = await Promise.all(concurrent.map(async response => {
            const body = await response.json();
            return { status: response.status, message: redact(body.message ?? body.msg ?? body.error ?? "") };
        }));
        assert.deepEqual(outcomes.map(response => response.status).sort(), [201, 409], JSON.stringify(outcomes));
    } finally {
        await second.stop();
    }
    assert.deepEqual(await query(platform, source.platform, "SELECT installation_id FROM op_sys_content_pair"), platformPair);
    assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_user WHERE account = 'dual-db-owner'"), [{ n: 1 }]);
    assert.deepEqual(await query(content, source.content, "SELECT count(*)::int AS n FROM mosaic_site_policy"), [{ n: 1 }]);
    pass("Setup 中断恢复与跨进程并发", "内容种子已提交后拒绝平台事务，沿原配对重试；两个 Core 同时 Setup 只保留一个管理员和一份站点策略");
}

async function assertIdentity(app, token, account) {
    assert.equal((await request(app, "GET", "/user/me", { token })).account, account);
    assert.equal((await request(app, "GET", "/auth/admin/session", { token })).purpose, "normal");
}

async function assertReader(app, token) {
    await assertIdentity(app, token, reader.account);
    await request(app, "GET", "/role/list", { token });
    await request(app, "GET", "/user/list", { token, denied: 403 });
}

async function assertBuiltinContent(app, token, form, article) {
    for (const [language, text] of Object.entries(localizedCopy)) {
        assert.equal(await request(app, "GET", `${publicCopy}?language=${language}`), text);
    }
    const translations = await request(app, "GET", "/i18n/payload-i18n?locale=ar");
    assert.equal(translations.messages.deployed, "جاهز");
    assert.deepEqual(await request(app, "GET", `/form/${form.id}/entries`, { token }), form.entries);
    assert.deepEqual(await request(app, "GET", "/public/dynamic-content/home.intro.html"), { type: "html", value: "<p>Introduction</p>" });
    assert.deepEqual(await request(app, "GET", "/public/dynamic-content/home.hero.ctaHref"), { type: "url", value: "/blog" });
    const published = await request(app, "GET", `/public/articles/${article.id}?language=${article.language}`);
    assert.equal(published.title, article.lastTitle);
    const stored = await request(app, "GET", `/article/${article.id}`, { token });
    const versions = await request(app, "GET", `/article/${article.id}/version`, { token });
    assert.ok(versions.some(version => version.id === stored.publishedVersionId && version.title === published.title));
}

async function verifyHomeBlocks(app, token, readerToken, cover) {
    const editor = "/system/content/home-copy";
    const publicContent = "/public/dynamic-content";
    await request(app, "PUT", `${editor}/home.hero.ctaHref`, { token: readerToken, data: { value: "/blog" }, denied: 403 });
    await request(app, "PUT", `${editor}/home.hero.ctaHref`, { token, data: { value: "javascript:alert(1)" }, denied: 400 });
    await request(app, "PUT", `${editor}/home.hero.ctaHref`, { token, data: { value: "/blog" } });
    await request(app, "PUT", `${editor}/home.intro.html`, { token, data: { value: "<p onclick=\"test()\">Introduction</p><script>test()</script>" } });
    await request(app, "PUT", `${editor}/home.hero.image`, { token, data: { value: cover.url } });
    assert.deepEqual(await request(app, "GET", `${publicContent}/home.hero.image`), { type: "image", value: cover.url });
    await request(app, "DELETE", `/files/${cover.id}`, { token, denied: 409 });
    await request(app, "DELETE", `${editor}/home.hero.image`, { token });
    await request(app, "GET", `${publicContent}/home.hero.image`, { denied: 404 });
    await request(app, "PUT", `${publicContent}/home.hero.ctaHref`, { data: { value: "/elsewhere" }, denied: 404 });
    await request(app, "POST", "/system/dictionary", { token, data: { collection: "dynamic-content", key, value: "legacy copy" }, denied: 409 });
    pass("首页可选区块", "富文本清理、链接白名单、图片引用保护、缺省与后台写权限；旧字典写入被拒绝");
}

async function restorePair() {
    for (const [database, restored, role] of [[source.platform, target.platform, platform], [source.content, target.content, content]]) {
        const archive = docker(["exec", "--user", "postgres", container, "pg_dump", "--format=custom", "--dbname", database]);
        assert.equal(archive.subarray(0, 5).toString(), "PGDMP");
        docker(["exec", "-i", "--user", "postgres", container, "pg_restore", "--single-transaction", "--no-owner", "--no-privileges", "--role", role.user,
            "--dbname", restored], { input: archive });
    }
}

async function assertStartupFailure(pair, brokenRole) {
    const unavailable = pair[brokenRole];
    const otherRole = brokenRole === "platform" ? "content" : "platform";
    await observer.query(`ALTER DATABASE ${unavailable} WITH ALLOW_CONNECTIONS false`);
    try {
        await query(otherRole === "content" ? content : platform, pair[otherRole], "SELECT 1");
        const app = await startCore(pair, `${brokenRole} unavailable`);
        assert.equal(await app.health(), null, "Failed startup must not open the health listener");
        const [code] = await waitBounded(app.exit, 50000, `${brokenRole} failure did not close Core`);
        assert.ok(code > 0, `${brokenRole} startup should exit with a failure status`);
        assert.equal(await app.health(), null);
        const log = app.logs();
        const stage = brokenRole === "platform" ? "Unable to connect to the database" : "cannot connect to Postgres";
        assert.ok(log.includes(stage) && log.includes(unavailable) && /not currently accepting connections/.test(log), log.slice(-4800));
        assert.doesNotMatch(log, /服务启动成功/);
    } finally {
        await observer.query(`ALTER DATABASE ${unavailable} WITH ALLOW_CONNECTIONS true`);
    }
}

async function verify() {
    await createPair(source);
    await assertBoundaries(source);
    assert.deepEqual(await query(platform, source.platform, "SELECT to_regclass('public.migrations') AS name"), [{ name: null }]);
    assert.deepEqual(await query(content, source.content, "SELECT to_regclass('public.payload_migrations') AS name"), [{ name: null }]);
    const fresh = await startCore(source, "empty instance");
    await fresh.ready();
    const platformMigrations = await query(platform, source.platform, "SELECT name FROM migrations ORDER BY id");
    const contentMigrations = await query(content, source.content, "SELECT name FROM payload_migrations ORDER BY name");
    assert.ok(platformMigrations.some(row => row.name === "Baseline1732000000000"));
    assert.ok(contentMigrations.some(row => row.name === "20261125_000001_mosaic_content"));
    const clientUsers = await query(platform, source.platform,
        "INSERT INTO op_biz_client_user (username) VALUES ('dual-db-client') RETURNING user_id");
    assert.match(clientUsers[0].user_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.equal((await request(fresh, "GET", "/setup/status")).isInitialized, false);
    pass("两库权限与空库迁移", `同一 PostgreSQL 15.20 实例使用两个无超管、禁止交叉登录的账号；TypeORM 迁移 ${platformMigrations.length} 项、Payload 迁移 ${contentMigrations.length} 项`);

    if (verifyBuiltins) await verifySetupRecovery(fresh);
    else await request(fresh, "POST", "/setup/initialize", { data: { ...admin, siteName: setupName } });
    assert.equal((await request(fresh, "GET", "/setup/status")).isInitialized, true);
    const { accessToken: adminToken } = await request(fresh, "POST", "/login", { data: admin });
    await assertIdentity(fresh, adminToken, admin.account);
    assert.deepEqual(await query(content, source.content, "SELECT count(*)::int AS n FROM mosaic_categories"), [{ n: 6 }]);
    assert.deepEqual(await query(content, source.content, "SELECT count(*)::int AS n FROM mosaic_articles"), [{ n: 0 }]);
    assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_article"), [{ n: 0 }]);
    const { id: roleId } = await request(fresh, "POST", "/role", { token: adminToken, data: { name: "dual-db-reader" } });
    await request(fresh, "PUT", `/role/${roleId}/perms`, { token: adminToken, data: { menuCodes: ["platform:role:read"] } });
    const { id: readerId } = await request(fresh, "POST", "/register", { token: adminToken, data: reader });
    await request(fresh, "PUT", "/user", { token: adminToken, data: { id: String(readerId), roleIds: [String(roleId)] } });
    const { accessToken: readerToken } = await request(fresh, "POST", "/login", { data: reader });
    await assertReader(fresh, readerToken);
    await request(fresh, "PUT", `/system/content/home-copy/${key}?language=en-US`, { token: adminToken, data: { value } });
    assert.equal(await request(fresh, "GET", publicCopy), value);
    assert.deepEqual(await query(content, source.content, "SELECT key, language, value FROM mosaic_home_copy"), [{ key, language: "en-US", value }]);
    pass("Setup、登录与角色授权", "编译后的生产 Core 完成真实 Setup 和管理登录；授权账号能查询角色、无法读取用户列表；同进程通过 Payload Local API 写入内容");
    let form;
    let article;
    let media;
    let remoteMedia;
    let verifyMediaReadback;
    let verifyMediaDeletionRecovery;
    if (verifyBuiltins) {
        const { verifyManagedSiteRaces } = await import("../../../scripts/lib/managed-site-acceptance.mjs");
        await verifyManagedSiteRaces({
            api: (route, { method = "GET", token, body, status } = {}) => request(fresh, method, route, { token, data: body, denied: status }),
            token: adminToken,
            createContentClient: () => client(content, source.content),
        });
        const { verifyPayloadTranslations } = await import("./lib/payload-i18n-acceptance.mjs");
        await verifyPayloadTranslations(fresh.origin, adminToken);
        const { verifyFormContent } = await import("../src/system/form/__tests__/form-content.http.mjs");
        form = await verifyFormContent(fresh.origin, adminToken);

        const { verifyPayloadMedia, verifyPayloadMediaReadback, verifyPayloadMediaDeletionRecovery, verifyPayloadMediaReferenceRaces, verifyPayloadRemoteMedia } = await import("./lib/payload-media-acceptance.mjs");
        media = await verifyPayloadMedia(fresh.origin, adminToken, { storageRoot: mediaRoot });
        verifyMediaReadback = verifyPayloadMediaReadback;
        verifyMediaDeletionRecovery = verifyPayloadMediaDeletionRecovery;
        if (rustfs) {
            remoteMedia = await verifyPayloadRemoteMedia(fresh.origin, adminToken, rustfs, () => client(content, source.content), media.otherToken);
        }
        const { verifySitePresentation, verifySitePublicationImpact } = await import("../src/system/site/__tests__/site-content.http.mjs");
        await verifySitePresentation(fresh.origin, adminToken, readerToken, setupName);
        await verifyHomeBlocks(fresh, adminToken, readerToken, media.cover);
        const { verifyPayloadArticles } = await import("../src/system/article/article-content.acceptance.mjs");
        article = await verifyPayloadArticles(fresh.origin, adminToken, runtimeSecrets.MOSAIC_PREVIEW_SECRET);
        await verifyPayloadMediaReferenceRaces(fresh.origin, adminToken, () => client(content, source.content));
        await verifySitePublicationImpact(fresh.origin, adminToken);
        if (verifyBlog) {
            const { verifyPayloadBlog } = await import("../../../scripts/lib/payload-blog-acceptance.mjs");
            await verifyPayloadBlog({ apiOrigin: fresh.origin, adminToken, internalSecret: runtimeSecrets.MOSAIC_INTERNAL_CALL_SECRET,
                serviceTokenSecret: runtimeSecrets.SERVICE_TOKEN_SECRET, categoryCode: article.categoryCode, article, portalPort });
        }

        const site = await request(fresh, "GET", "/site", { token: adminToken });
        const enabledLanguages = [...new Set([...site.config.enabledLanguages, ...Object.keys(localizedCopy)])];
        await request(fresh, "PUT", "/site", { token: adminToken, data: { config: { ...site.config, enabledLanguages },
            expectedPresentationRevision: site.presentationRevision, expectedPolicyRevision: site.policyRevision } });
        assert.equal(await request(fresh, "GET", `${publicCopy}?language=ar`), value);
        for (const [language, text] of Object.entries(localizedCopy)) {
            await request(fresh, "PUT", `/system/content/home-copy/${key}?language=${language}`, { token: adminToken, data: { value: text } });
        }
        await assertBuiltinContent(fresh, adminToken, form, article);
        assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_dictionary WHERE collection = 'dynamic-content'"), [{ n: 0 }]);
        assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_i18n_entry WHERE namespace = 'payload-i18n'"), [{ n: 0 }]);
        assert.deepEqual(await query(content, source.content, "SELECT count(*)::int AS n FROM mosaic_translations WHERE namespace = 'payload-i18n'"), [{ n: 3 }]);
        assert.deepEqual(await query(platform, source.platform, "SELECT count(*)::int AS n FROM op_sys_form_schema"), [{ n: 0 }]);
        assert.deepEqual(await query(content, source.content, "SELECT count(*)::int AS n FROM mosaic_forms"), [{ n: 1 }]);
        pass("内置内容写入引擎", "三种运行时语言的首页文案直接读回，词条和表单定义只在 Payload 中落库");
    }
    await fresh.stop();
    fresh.assertStorageCredentialsRedacted();

    const restarted = await startCore(source, "source restart");
    await restarted.ready();
    assert.equal((await request(restarted, "GET", "/setup/status")).isInitialized, true);
    await assertIdentity(restarted, adminToken, admin.account);
    await assertReader(restarted, readerToken);
    assert.equal(await request(restarted, "GET", publicCopy), value);
    if (form) await assertBuiltinContent(restarted, adminToken, form, article);
    if (media) {
        await verifyMediaReadback(restarted.origin, adminToken, media);
        await verifyMediaDeletionRecovery(restarted.origin, adminToken, media.deletion);
    }
    if (remoteMedia) await verifyMediaReadback(restarted.origin, adminToken, remoteMedia);
    assert.deepEqual(await query(platform, source.platform, "SELECT name FROM migrations ORDER BY id"), platformMigrations);
    assert.deepEqual(await query(content, source.content, "SELECT name FROM payload_migrations ORDER BY name"), contentMigrations);
    await restarted.stop();
    restarted.assertStorageCredentialsRedacted();
    pass("重启读回", "既有管理会话、角色和内容继续有效，两套迁移记录原样保留");

    await createPair(target);
    await restorePair();
    await cp(mediaRoot, restoredMediaRoot, { recursive: true });
    await assertBoundaries(target);
    const recovered = await startCore(target, "restored instance");
    await recovered.ready();
    await assertIdentity(recovered, adminToken, admin.account);
    await assertReader(recovered, readerToken);
    const { accessToken: recoveredAdmin } = await request(recovered, "POST", "/login", { data: admin });
    await assertIdentity(recovered, recoveredAdmin, admin.account);
    assert.equal(await request(recovered, "GET", publicCopy), value);
    if (form) await assertBuiltinContent(recovered, recoveredAdmin, form, article);
    if (media) await verifyMediaReadback(recovered.origin, recoveredAdmin, media);
    if (remoteMedia) await verifyMediaReadback(recovered.origin, recoveredAdmin, remoteMedia);
    assert.deepEqual(await query(platform, target.platform, "SELECT user_id FROM op_biz_client_user WHERE username = 'dual-db-client'"), clientUsers);
    await recovered.stop();
    recovered.assertStorageCredentialsRedacted();
    pass("成对备份恢复", "停写后分别 pg_dump，向全新逻辑库 pg_restore；原管理员可重新登录，角色授权及已保存内容可读，恢复库账号仍无法相互连接");

    if (remoteMedia) {
        const wrongKey = randomBytes(32).toString("base64");
        secrets.push(wrongKey);
        const rejected = await startCore(target, "wrong storage credential encryption key", wrongKey);
        const [code] = await waitBounded(rejected.exit, 20000, "Core did not reject a mismatched media key");
        assert.equal(code, 1);
        assert.match(rejected.logs(), /STORAGE_CREDENTIAL_UNAVAILABLE/);
        assert.equal(await rejected.health(), null);
        rejected.assertStorageCredentialsRedacted();
        pass("媒体重启和恢复", "本地及 RustFS 原图与缩略图校验和及授权保持一致，日志无凭据明文，错误密钥阻止就绪");
    }

    await assertStartupFailure(target, "content");
    await assertStartupFailure(target, "platform");
    if (verifyBuiltins) {
        const unpaired = { platform: target.platform, content: "mosaic_unpaired_content" };
        await observer.query(`CREATE DATABASE ${unpaired.content} OWNER ${content.user} TEMPLATE template0`);
        const rejected = await startCore(unpaired, "different content database");
        const [code] = await waitBounded(rejected.exit, 20000, "Core did not reject an unpaired content database");
        assert.equal(code, 1);
        assert.match(rejected.logs(), /CONTENT_SITE_(?:NOT_INITIALIZED|INSTALLATION_MISMATCH)/);
        assert.equal(await rejected.health(), null);
        pass("不配对的逻辑库", "已完成 Setup 的平台库拒绝搭配无对应安装身份的内容库");
    }
    const resumed = await startCore(target, "after database recovery");
    await resumed.ready();
    await assertReader(resumed, readerToken);
    assert.equal(await request(resumed, "GET", publicCopy), value);
    await resumed.stop();
    pass("两库故障诊断与恢复", "逐库禁用连接，另一库仍连通；生产 Core 拒绝就绪并给出故障库和阶段，重新开放后读回授权及内容");

    await query(content, target.content, "ALTER TABLE mosaic_translations RENAME TO mosaic_translations_hidden_for_test");
    try {
        const invalid = await startCore(target, "missing content relation");
        const [code] = await waitBounded(invalid.exit, 20000, "Core did not reject an incomplete content schema");
        assert.equal(code, 1);
        assert.match(invalid.logs(), /CONTENT_SCHEMA_RELATION_MISSING/);
        assert.equal(await invalid.health(), null);
    } finally {
        await query(content, target.content, "ALTER TABLE mosaic_translations_hidden_for_test RENAME TO mosaic_translations");
    }
    pass("内容库结构检查", "迁移记录正常而必需数据库表缺失时拒绝就绪，未自动重建表");
}

try {
    await prepare();
    await startDatabase();
    if (verifyRustfs) {
        const { createPayloadRustfsFixture } = await import("./lib/payload-media-acceptance.mjs");
        rustfs = createPayloadRustfsFixture(`${container}-rustfs`, docker);
        secrets.push(...Object.values(rustfs.credentials));
        await rustfs.start();
    }
    console.log(`Node ${process.version} / Payload and PostgreSQL adapter ${VERSION} / TypeORM ${await installedVersion("typeorm")} / PostgreSQL 15.20`);
    await verify();
} catch (error) {
    console.error(redact(error.stack || error));
    process.exitCode = 1;
} finally {
    try {
        await Promise.allSettled([...children].map(async child => {
            const exited = once(child, "exit");
            child.kill("SIGKILL");
            await exited;
        }));
        await observer?.end();
        if (containerStarted) docker(["stop", "-t", "3", container]);
    } finally {
        try { rustfs?.stop(); }
        finally { await rm(run, { recursive: true, force: true }); }
    }
}
