// 1.1: production Core entry + a test-only Nest provider + an owned PostgreSQL container.
// By default, apply the same dependency patches as the workspace. Use --upstream for the failure control.
// Optional --deps-dir=/absolute/path uses a copy of an existing npm installation when applying patches.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { buildPilotCore, coreRoot, freePort } from "./lib/pilot-core-build.mjs";

const args = process.argv.slice(2);
const VERSION = args.find(value => value.startsWith("--version="))?.slice("--version=".length) ?? "3.94.2";
assert.ok(["3.94.1", "3.94.2"].includes(VERSION), "Unsupported Payload/adapter version for this experiment");
const USE_PATCHES = VERSION === "3.94.2" && !args.includes("--upstream");
const TRANSACTION_PATCHES = [
    ["@payloadcms/drizzle", "3.94.2", "@payloadcms__drizzle@3.94.2.patch"],
    ["drizzle-orm", "0.45.2", "drizzle-orm@0.45.2.patch"],
];
const IMAGE = "postgres:15-alpine@sha256:23799e521dee9265a8b388ecf3bc0f1eaa34b95be67f5a76af4f8f6adb44c720";
const container = `mosaic-payload-pg-lab-${randomBytes(8).toString("hex")}`;
const password = randomBytes(24).toString("hex");
const run = await realpath(await mkdtemp(join(tmpdir(), "mosaic-payload-postgres-")));
const deps = join(run, "deps");
const runtime = join(run, "runtime");
const own = new Set();
const findings = [];
let database;
let containerStarted = false;
let lab;
let core;
let observer;
const pass = (name, detail) => console.log(`PASS ${name} — ${detail}`);
const block = (name, detail) => { findings.push(name); console.log(`BLOCK ${name} — ${detail}`); };

function docker(args, env = process.env) {
    const result = spawnSync("docker", args, { encoding: "utf8", env, timeout: 120000 });
    if (result.error || result.status !== 0) throw new Error(`Disposable PostgreSQL command failed: docker ${args[0]} ${result.error?.code ?? result.stderr?.trim() ?? ""}`);
    return result.stdout.trim();
}

async function prepare() {
    assert.equal(process.version, "v22.23.5", "Use the Node version pinned for this experiment");
    const reuse = args.find(value => value.startsWith("--deps-dir="))?.slice("--deps-dir=".length);
    await mkdir(runtime);
    if (!reuse) {
        await mkdir(deps);
        const installed = spawnSync("npm", ["install", "--prefix", deps, "--registry", "https://registry.npmjs.org", "--prefer-offline", "--ignore-scripts",
            "--no-audit", "--no-fund", "--save-exact", `payload@${VERSION}`, `@payloadcms/db-postgres@${VERSION}`], { stdio: "inherit", timeout: 240000 });
        if (installed.status !== 0) throw new Error("Could not install the pinned, isolated experiment dependencies");
    }
    let modules = resolve(reuse || deps, "node_modules");
    if (reuse && USE_PATCHES) {
        // Never patch a caller's dependency installation in place.
        await mkdir(deps);
        const copy = join(deps, "node_modules");
        await cp(modules, copy, { recursive: true, verbatimSymlinks: true });
        modules = copy;
    }
    await symlink(modules, join(runtime, "node_modules"), "dir");
    for (const name of ["payload", "@payloadcms/db-postgres"]) {
        assert.equal(JSON.parse(await readFile(join(modules, name, "package.json"), "utf8")).version, VERSION);
    }
    if (USE_PATCHES) {
        for (const [name, version, filename] of TRANSACTION_PATCHES) {
            const directory = join(modules, name);
            assert.equal(await realpath(directory), directory, "Patch targets must be inside the temporary npm installation");
            assert.equal(JSON.parse(await readFile(join(directory, "package.json"), "utf8")).version, version);
            const file = resolve(coreRoot, "..", "..", "patches", filename);
            const applied = spawnSync("git", ["apply", file], { cwd: directory, encoding: "utf8" });
            assert.equal(applied.status, 0, `Apply ${filename}: ${applied.error ?? applied.stderr}`);
        }
    }
    for (const file of ["payload-postgres-lab.cjs", "payload-postgres-lab.sql"]) {
        await cp(join(coreRoot, "scripts", "lib", file), join(runtime, file));
    }
    lab = (await import(pathToFileURL(join(runtime, "payload-postgres-lab.cjs")).href)).default;
    core = await buildPilotCore(run);

    const preload = join(core, "postgres-lab-preload.cjs");
    await writeFile(preload, `
const assert = require("node:assert/strict");
require("reflect-metadata");
const { Module } = require("@nestjs/common");
const { NestFactory } = require("@nestjs/core");
const { AppModule } = require("./dist/src/app.module");
const { open, describeError } = require(${JSON.stringify(join(runtime, "payload-postgres-lab.cjs"))});
assert.equal(process.env.NODE_ENV, "production");
assert.equal(process.env.APP_LISTEN_HOST, "127.0.0.1");
assert.ok(process.send);
class PostgresLabLifecycle {
    async onModuleInit() {
        this.lab = await open();
        process.on("message", async ({ id, operation, input }) => {
            try { process.send({ id, result: await this.lab.handle(operation, input) }); }
            catch (error) { process.send({ id, error: describeError(error) }); }
        });
    }
    async onModuleDestroy() {
        await this.lab?.close();
        process.send({ type: "closed" });
    }
}
class PostgresLabModule {}
Module({ providers: [PostgresLabLifecycle] })(PostgresLabModule);
Reflect.defineMetadata("imports", [...Reflect.getMetadata("imports", AppModule), PostgresLabModule], AppModule);
const create = NestFactory.create.bind(NestFactory);
NestFactory.create = async (...args) => {
    const app = await create(...args);
    app.enableShutdownHooks(["SIGTERM"]);
    return app;
};
`);
    return preload;
}

async function startDatabase() {
    docker(["run", "--rm", "-d", "--name", container, "--publish", "127.0.0.1::5432",
        "-e", "POSTGRES_PASSWORD", "-e", "POSTGRES_DB=content_lab", IMAGE], { ...process.env, POSTGRES_PASSWORD: password });
    containerStarted = true;
    const published = docker(["port", container, "5432/tcp"]);
    const port = /^127\.0\.0\.1:(\d+)$/.exec(published)?.[1];
    assert.ok(port, "PostgreSQL must only bind a loopback port");
    const pg = (await import(pathToFileURL(join(runtime, "node_modules", "pg", "lib", "index.js")).href)).default;
    database = `postgres://postgres:${password}@127.0.0.1:${port}/content_lab`;
    for (let attempt = 0; attempt < 45; attempt++) {
        const probe = new pg.Client({ connectionString: database, connectionTimeoutMillis: 1000, application_name: "mosaic_lab_observer" });
        try {
            await probe.connect();
            observer = probe;
            assert.deepEqual((await observer.query("select to_regclass('public.payload_migrations') as table_name")).rows, [{ table_name: null }]);
            return;
        } catch (error) {
            await probe.end().catch(() => {});
            if (attempt === 44) throw error;
            await delay(250);
        }
    }
}

function waitBounded(promise, ms, message) {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms);
    })]).finally(() => clearTimeout(timer));
}

async function startCore(actor, preload, interrupt = false) {
    const port = await freePort();
    const probeSecret = randomBytes(32).toString("hex");
    const output = [];
    const child = spawn(process.execPath, ["--require", preload, join(core, "dist", "src", "main.js")], {
        cwd: core,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
        env: {
            PATH: process.env.PATH,
            NODE_ENV: "production", SENTRY_DSN: "", BACKUP_ENABLED: "false",
            APP_PORT: String(port), APP_LISTEN_HOST: "127.0.0.1",
            DATABASE_PROVIDER: "sqlite", SQLITE_DATABASE_PATH: join(run, `${actor}.sqlite`),
            CACHE_PROVIDER: "memory", STORAGE_PROVIDER: "local", STORAGE_DATA_DIR: join(run, actor, "media"),
            MOSAIC_MF_STORE: join(run, actor, "mf"), LOG_DIR: join(run, actor, "logs"),
            JWT_SECRET: randomBytes(32).toString("hex"),
            MOSAIC_PREVIEW_SECRET: randomBytes(32).toString("hex"),
            AUTH_SECRET_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
            SERVICE_TOKEN_SECRET: randomBytes(32).toString("hex"),
            MOSAIC_INTERNAL_CALL_SECRET: probeSecret,
            MOSAIC_PG_LAB_URL: database, MOSAIC_PG_LAB_ACTOR: actor, MOSAIC_PG_LAB_INTERRUPT: interrupt ? "1" : "0",
        },
    });
    own.add(child);
    const ended = once(child, "exit");
    ended.then(() => own.delete(child), () => own.delete(child));
    for (const stream of [child.stdout, child.stderr]) stream.on("data", bytes => {
        output.push(bytes.toString().replaceAll(password, "[redacted]").replaceAll(probeSecret, "[redacted]"));
        if (output.length > 45) output.shift();
    });
    const pending = new Map();
    const messages = new Set();
    let sequence = 0;
    child.on("message", ({ id, result, error, type }) => {
        if (type) messages.add(type);
        const call = pending.get(id);
        if (call) {
            pending.delete(id);
            if (error) call.reject(Object.assign(new Error(error.message), { code: error.code }));
            else call.resolve(result);
        }
    });
    ended.then(() => {
        for (const call of pending.values()) call.reject(new Error(`${actor} exited during request\n${output.join("").slice(-3500)}`));
        pending.clear();
    }).catch(() => {});
    const health = `http://127.0.0.1:${port}/api/health`;
    const waitingFor = async (predicate, label) => {
        for (let attempt = 0; attempt < 200; attempt++) {
            if (child.exitCode !== null || child.signalCode !== null) break;
            if (await predicate()) return;
            await delay(125);
        }
        throw new Error(`${actor} did not reach ${label}\n${output.join("").slice(-7000)}`);
    };
    if (interrupt) await waitingFor(() => messages.has("migration-paused"), "interrupted migration");
    else await waitingFor(async () => {
        try {
            const response = await fetch(health, { headers: { "x-mosaic-internal-secret": probeSecret }, signal: AbortSignal.timeout(800) });
            await response.body?.cancel();
            if (response.status === 403) throw new Error("Production internal health probe rejected its isolated credentials");
            return response.ok;
        } catch (error) {
            if (error instanceof TypeError || error?.name === "TimeoutError") return false;
            throw error;
        }
    }, "HTTP readiness");
    return {
        actor, child, health, messages,
        send(operation, input) {
            const id = ++sequence;
            const result = new Promise((resolve, reject) => {
                pending.set(id, { resolve, reject });
                child.send({ id, operation, input }, error => {
                    if (error) { pending.delete(id); reject(error); }
                });
            });
            return waitBounded(result, 20000, `${actor}: ${operation} timed out`);
        },
        async stop(signal = "SIGTERM") {
            child.kill(signal);
            return waitBounded(ended, 12000, `${actor} did not shut down; last log: ${output.join("").slice(-3500)}`);
        },
    };
}

const connectionCount = async actor => Number((await observer.query("select count(*) as count from pg_stat_activity where application_name = $1", [actor])).rows[0].count);
async function assertDrained(actor) {
    for (let attempt = 0; attempt < 40 && await connectionCount(actor); attempt++) await delay(100);
    assert.equal(await connectionCount(actor), 0, `PostgreSQL connections left after ${actor} exited`);
}
const migrationNames = async () => (await observer.query("select name from payload_migrations order by name")).rows.map(row => row.name);

async function verify(preload) {
    const interrupted = await startCore("mosaic_lab_interrupted", preload, true);
    await assert.rejects(fetch(interrupted.health, { signal: AbortSignal.timeout(1200) }));
    assert.deepEqual(await migrationNames(), [lab.MIGRATION]);
    assert.equal((await observer.query("select to_regclass('lab_migration_checkpoint') as value")).rows[0].value, null);
    assert.equal((await interrupted.stop("SIGKILL"))[1], "SIGKILL");
    await assertDrained(interrupted.actor);
    assert.deepEqual(await migrationNames(), [lab.MIGRATION]);
    assert.equal((await observer.query("select to_regclass('lab_migration_checkpoint') as value")).rows[0].value, null);

    let first = await startCore("mosaic_lab_a", preload);
    const ready = await first.send("ready");
    assert.equal(ready.mode, "production");
    assert.equal(ready.adapter, "postgres");
    assert.deepEqual(await migrationNames(), [lab.MIGRATION, lab.CHECKPOINT]);
    pass("生产 Core 加载与空库迁移", `正式编译入口 /api/health 就绪；Node ${ready.node}，Payload/adapter ${VERSION}，PostgreSQL ${ready.version}，${USE_PATCHES ? "仓库事务补丁" : "上游原版"}`);
    pass("迁移中断恢复", "收到上一步已提交、下一步 DDL 尚未提交的信号后强制退出；重开只应用缺失迁移，迁移表无重记录");

    const second = await startCore("mosaic_lab_b", preload);
    assert.ok(await connectionCount(first.actor) > 0 && await connectionCount(second.actor) > 0, "Both Core processes must hold independent PostgreSQL pools");
    const seed = await first.send("seed");
    const view = () => second.send("view", seed);
    let previous = await view();
    const intent = (commandKey, expected = previous.revision) => ({ ...seed, commandKey, expected, title: `Publish ${commandKey}` });
    const keepOnlyOnce = async (before, result, command) => {
        assert.equal(result.status, "committed", JSON.stringify(result));
        const after = await view();
        assert.equal(after.revision, before.revision + 1);
        assert.equal(after.title, command.title);
        assert.deepEqual(after.category, [seed.category]);
        assert.equal(after.publishedVersion, result.receipt.version);
        assert.equal(after.versions.length, before.versions.length + 1);
        const writtenVersion = after.versions.find(version => version.id === after.publishedVersion);
        assert.equal(writtenVersion?.key, command.commandKey);
        assert.equal(writtenVersion?.title, command.title);
        assert.deepEqual(writtenVersion?.category, [seed.category]);
        assert.equal(after.receipts.length, before.receipts.length + 1);
        assert.deepEqual(after.receipts.at(-1), result.receipt);
        return after;
    };
    await first.send("diagnostics");
    const failed = intent("after-write");
    const aborted = await first.send("publish", { ...failed, fault: "after-write" });
    assert.equal(aborted.code, "PILOT_BEFORE_COMMIT", JSON.stringify(aborted));
    assert.deepEqual(await view(), previous);
    const rolled = await first.send("diagnostics");
    assert.ok(rolled.trace.some(event => event.phase === "rollback" && event.result === "ROLLBACK"));
    assert.deepEqual(rolled.checkout, []);
    assert.equal(rolled.sessions, 0);
    assert.equal(aborted.adapterError, undefined, "An intentional rollback must succeed without an adapter error");
    const applied = await first.send("publish", failed);
    previous = await keepOnlyOnce(previous, applied, failed);
    assert.deepEqual(await second.send("publish", failed), { status: "replayed", receipt: applied.receipt });
    assert.equal((await second.send("publish", { ...failed, title: "Different input" })).code, "PILOT_IDENTITY_CONFLICT");
    assert.deepEqual(await view(), previous);
    pass("原生内容、版本、关系与回执", "提交前注入失败，另一池读到原值；同命令重试仅提交一次，重放返回原回执，不同输入拒绝");

    const racing = Array.from({ length: 20 }, (_, index) => intent(`race-${index}`));
    const results = await Promise.all(racing.map((command, index) => (index % 2 === 0 ? first : second).send("publish", command)));
    assert.equal(results.filter(value => value.status === "committed").length, 1, JSON.stringify(results));
    assert.equal(results.filter(value => value.status === "conflict").length, 19);
    const winner = results.findIndex(value => value.status === "committed");
    previous = await keepOnlyOnce(previous, results[winner], racing[winner]);
    pass("两池 20 路同基线竞争", "1 成功、19 冲突，另一连接只读到一个新增原生版本及回执");

    const rejected = intent("commit-rejected");
    await first.send("diagnostics");
    const rejection = await first.send("publish", { ...rejected, fault: "commit-rejected" });
    assert.equal(rejection.status, "commit-unconfirmed", JSON.stringify(rejection));
    assert.deepEqual(await view(), previous);
    const afterRejected = await first.send("diagnostics");
    assert.ok(afterRejected.trace.some(event => event.phase === "commit" && event.error === "23514"), JSON.stringify(afterRejected));
    assert.deepEqual(afterRejected.checkout, []);
    assert.equal(afterRejected.sessions, 0);
    if (!rejection.adapterError) block("COMMIT 错误未由 adapter 传播", "PostgreSQL 因延迟约束拒绝提交，但官方 commitTransaction 正常返回；新连接查不到回执，保护层才拒绝确认");
    else {
        assert.equal(rejection.adapterError.code, "23514");
        pass("COMMIT 错误传播", "真实延迟约束拒绝并向调用层传回 23514；无部分数据、残留会话或滞留连接");
    }
    previous = await keepOnlyOnce(previous, await first.send("publish", rejected), rejected);

    const lost = intent("lost-ack");
    await first.send("diagnostics");
    const recovered = await first.send("publish", { ...lost, fault: "commit-ack" });
    const lostEvidence = await first.send("diagnostics");
    assert.ok(lostEvidence.trace.some(event => event.phase === "commit" && event.result === "COMMIT"));
    assert.ok(lostEvidence.trace.some(event => event.phase === "commit" && event.error === "PILOT_COMMIT_ACK_LOST"));
    assert.deepEqual(lostEvidence.checkout, []);
    assert.equal(lostEvidence.sessions, 0);
    if (USE_PATCHES) assert.equal(recovered.adapterError?.code, "PILOT_COMMIT_ACK_LOST");
    previous = await keepOnlyOnce(previous, recovered, lost);
    assert.deepEqual(await second.send("publish", lost), { status: "replayed", receipt: recovered.receipt });
    pass("提交结果不确定时核对回执", "真实 COMMIT 后注入确认丢失；重新读取同一命令身份的回执确认已提交，重试没有重复发布");

    const rollback = intent("rollback-fault");
    await first.send("diagnostics");
    const rollFailure = await first.send("publish", { ...rollback, fault: "rollback" });
    assert.equal(rollFailure.code, "PILOT_BEFORE_COMMIT", JSON.stringify(rollFailure));
    const rollEvidence = await first.send("diagnostics");
    const rollbackError = rollEvidence.trace.find(event => event.phase === "rollback" && event.error);
    assert.ok(rollbackError, JSON.stringify(rollEvidence));
    assert.deepEqual(rollEvidence.checkout, []);
    assert.equal(rollEvidence.sessions, 0);
    assert.deepEqual(await view(), previous);
    if (!rollFailure.adapterError) block("ROLLBACK 错误未由 adapter 传播", "回滚前终止实际连接；数据库撤销写入并释放连接，但官方 rollbackTransaction 没有返回该错误");
    else {
        assert.match(rollFailure.adapterError.message, /transaction cleanup failed/i);
        if (/^[0-9A-Z]{5}$/.test(rollbackError.error)) assert.equal(rollFailure.adapterError.code, rollbackError.error);
        assert.ok(rollEvidence.trace.some(event => event.phase === "discard" && event.pid === rollbackError.pid));
        pass("ROLLBACK 错误传播", "回滚连接断开，调用层收到失败，连接销毁且无部分写入");
    }
    previous = await keepOnlyOnce(previous, await first.send("publish", rollback), rollback);

    const begin = intent("begin-fault");
    await first.send("diagnostics");
    const beginAttempts = USE_PATCHES ? lab.POOL_MAX * 2 + 1 : 1;
    for (let attempt = 0; attempt < beginAttempts; attempt++) {
        await assert.rejects(first.send("publish", { ...begin, fault: "begin" }), error => {
            assert.match(error.message, /cannot begin transaction/i);
            if (USE_PATCHES) assert.equal(error.code, "42601");
            return true;
        });
    }
    const beginEvidence = await first.send("diagnostics");
    const failedBegins = beginEvidence.trace.filter(event => event.phase === "begin" && event.error === "42601");
    assert.equal(failedBegins.length, beginAttempts, JSON.stringify(beginEvidence));
    assert.equal(beginEvidence.sessions, 0);
    assert.deepEqual(await view(), previous);
    if (beginEvidence.checkout.length) {
        assert.equal(USE_PATCHES, false, "The patched adapter must not leak or require explicit connection cleanup");
        block("BEGIN 失败泄漏连接池借出槽", `BEGIN 错误可见，但仍有 ${beginEvidence.checkout.length} 个连接未归还；仅在实验清理时显式释放`);
        await first.send("clean-fault-fixture");
    } else if (USE_PATCHES) {
        assert.equal(beginEvidence.pool.waiting, 0);
        assert.equal(beginEvidence.pool.total, beginEvidence.pool.idle);
        const discarded = new Set(beginEvidence.trace.filter(event => event.phase === "discard").map(event => event.pid));
        assert.ok(failedBegins.every(event => discarded.has(event.pid)), JSON.stringify(beginEvidence));
    }
    previous = await keepOnlyOnce(previous, await first.send("publish", begin), begin);
    if (!beginEvidence.checkout.length) pass("BEGIN 错误传播与释放", `容量 ${lab.POOL_MAX} 的池连续 ${beginAttempts} 次真实拒绝；无借出连接或排队，原命令无需重启即可提交一次`);

    await first.stop();
    assert.ok(first.messages.has("closed"), "Core did not report Payload shutdown hook completion");
    await assertDrained(first.actor);
    first = await startCore("mosaic_lab_a", preload);
    assert.deepEqual(await first.send("view", seed), previous);
    assert.deepEqual(await migrationNames(), [lab.MIGRATION, lab.CHECKPOINT]);
    await first.stop();
    await second.stop();
    assert.ok(first.messages.has("closed") && second.messages.has("closed"), "Core did not complete shutdown");
    await assertDrained(first.actor);
    await assertDrained(second.actor);
    pass("重启与正常退出", "生产 Core 重启后读回同一公开内容、版本和回执；正常关闭后两个池连接均为零");
}

try {
    const preload = await prepare();
    await startDatabase();
    await verify(preload);
    if (findings.length) {
        console.log(`1.1 未通过全部验收：${findings.length} 项 adapter/驱动故障用例阻塞。`);
        process.exitCode = 2;
    } else console.log("1.1 所有检查通过。");
} catch (error) {
    console.error(String(error.stack || error).replaceAll(password, "[redacted]"));
    process.exitCode = 1;
} finally {
    for (const child of own) {
        if (child.exitCode !== null || child.signalCode !== null) continue;
        const gone = once(child, "exit");
        child.kill("SIGKILL");
        await gone.catch(() => {});
    }
    await observer?.end().catch(() => {});
    if (containerStarted) docker(["stop", "-t", "3", container]);
    await rm(run, { recursive: true, force: true });
}
