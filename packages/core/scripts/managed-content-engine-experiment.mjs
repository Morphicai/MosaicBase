#!/usr/bin/env node
/**
 * 任务 0.3 — 统一内容管理引擎实验（隔离 SQLite，不触碰任何体验数据）。
 *
 * 运行：volta run --node 22.23.5 pnpm --filter @mosaic-base/core pilot:managed-content-engine
 *
 * 证明的是数据库语义，不是产品闭环（0.4 / 0.5 另有证据脚本）：
 *   E1 复合唯一键（含绕过引擎的裸 SQL 重复写入）
 *   E2 单条保留键的创建竞争（单连接并发、多进程同时放行、经引擎保存）
 *   E3 记录修订比较并交换
 *   E4 模型与记录之间的原子性：在「引擎已读完、写入语句尚未发出」的窗口里，
 *      由另一条连接提交停用 / 换定义 / 并发改写，并附不带守护条件的对照组与两个提交顺序
 *   E5 多进程压力（读写之间反复停用/启用）
 *   E6 故障注入（触发器中止语句）后换新连接重启，确认没有部分写入
 *   E7 写入进程被 SIGKILL 后重启，确认状态是目标序列的完整前缀
 *   E8 库端筛选后分页、游标边界、隐藏与归档
 *   E9 唯一约束被移除时存储层能否发现
 *
 * 每条连接一个进程：同一连接上的语句本来就会串行，只有跨进程才存在真实的并发写入。
 * 引擎与存储都是 Core 运行时加载的那份编译产物，不是另写的一份实现。
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { buildPilotCore, coreRoot } from "./lib/pilot-core-build.mjs";

const WORKER_SCRIPT = join(coreRoot, "scripts", "lib", "managed-content-worker.mjs");
const SITE = { kind: "site", key: "site" };
const EVENTS = { kind: "app", key: "events" };
const SECRET = randomBytes(32).toString("hex");
const languages = async () => ({ defaultLanguage: "en-US", enabledLanguages: ["en-US", "zh-CN"] });
const language = (text) => ({ "en-US": text, "zh-CN": `${text}（中）` });
const field = (key, type, extra = {}) => ({ key, type, label: language(key), ...extra });
const definition = (kind, modelKey, fields) => ({ kind, modelKey, label: language(modelKey), listColumns: [], fields });
const NOTE = field("note", "text");
const modelId = (scope, modelKey) => `${scope.kind}:${scope.key}:${modelKey}`;
const now = () => new Date().toISOString();
const sum = (values) => values.reduce((total, value) => total + value, 0);
/** 错误及其 cause 链上的全部消息：驱动把 SQLite 原文放在 cause 里，只看 message 会漏掉真正的原因。 */
const chainText = (error) => {
    const parts = [];
    for (let current = error, depth = 0; current && depth < 8; current = current.cause, depth += 1) parts.push(String(current.message ?? current));
    return parts.join(" ← ");
};

let ManagedContentStore;
let ManagedContentEngine;
let ManagedContentError;
let SINGLETON_RECORD_KEY;
let passed = 0;

const pass = (name, evidence) => {
    passed += 1;
    console.log(`PASS ${name}${evidence === undefined ? "" : ` — ${evidence}`}`);
};

/** 断言一次调用以给定的业务错误失败，并把它交还给调用方继续核对细节。 */
const rejects = async (work, status, failureCode) => {
    try {
        await work();
    } catch (error) {
        assert.ok(error instanceof ManagedContentError, `expected ManagedContentError, got ${error?.message}`);
        assert.equal(error.status, status, `${failureCode}: status`);
        assert.equal(error.failureCode, failureCode, `${failureCode}: failureCode`);
        return error;
    }
    throw new Error(`expected ${failureCode} (${status}) but the call succeeded`);
};

/** 模板字符串形式的带参 SQL，走存储层同一个 drizzle 句柄。 */
const tagged = (store) => (text, params = []) => {
    const parts = text.split("?");
    return store.raw().sql(Object.assign(parts, { raw: parts.slice() }), ...params);
};

class Worker {
    constructor(child, index) {
        this.child = child;
        this.index = index;
        this.pending = new Map();
        this.events = [];
        this.waiters = [];
        this.sequence = 0;
        child.stderr.on("data", (chunk) => process.stderr.write(`[worker ${index}] ${chunk}`));
        child.on("message", (message) => this.receive(message));
        child.on("exit", (code, signal) => {
            const error = new Error(`worker ${index} exited (${signal ?? code})`);
            for (const entry of this.pending.values()) {
                clearTimeout(entry.timer);
                entry.reject(error);
            }
            this.pending.clear();
            for (const waiter of this.waiters.splice(0)) {
                clearTimeout(waiter.timer);
                waiter.reject(error);
            }
        });
    }

    static start(index, env) {
        const child = spawn(process.execPath, [WORKER_SCRIPT], { env: { ...env, MOSAIC_PILOT_WORKER: String(index) }, stdio: ["ignore", "ignore", "pipe", "ipc"] });
        const worker = new Worker(child, index);
        return worker.event("ready", undefined, 120000).then(() => worker);
    }

    call(op, args, timeoutMs = 60000) {
        const id = ++this.sequence;
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                this.pending.delete(id);
                reject(new Error(`worker ${this.index}: ${op} timed out`));
            }, timeoutMs);
            this.pending.set(id, { resolve, reject, timer });
            this.child.send({ id, op, args }, (error) => {
                if (!error) return;
                clearTimeout(timer);
                this.pending.delete(id);
                reject(error);
            });
        });
    }

    arm(op, args) {
        return this.call("arm", { op, args });
    }

    go() {
        this.child.send({ op: "go" });
    }

    event(type, match = () => true, timeoutMs = 30000) {
        const found = this.events.findIndex((event) => event.type === type && match(event));
        if (found >= 0) return Promise.resolve(this.events.splice(found, 1)[0]);
        return new Promise((resolve, reject) => {
            const waiter = {
                type,
                match,
                resolve,
                reject,
                timer: setTimeout(() => {
                    this.waiters = this.waiters.filter((entry) => entry !== waiter);
                    reject(new Error(`worker ${this.index}: timed out waiting for ${type}`));
                }, timeoutMs),
            };
            this.waiters.push(waiter);
        });
    }

    receive(message) {
        if (message.id !== undefined && this.pending.has(message.id)) {
            const entry = this.pending.get(message.id);
            this.pending.delete(message.id);
            clearTimeout(entry.timer);
            if (message.ok) entry.resolve(message.result);
            else {
                const failure = message.error ?? {};
                entry.reject(
                    Object.assign(new Error([failure.message ?? "worker call failed", ...(failure.chain ?? []).map((link) => link.message)].join(" ← ")), { failure }),
                );
            }
            return;
        }
        this.events.push(message);
        for (const waiter of [...this.waiters]) {
            const found = this.events.findIndex((event) => event.type === waiter.type && waiter.match(event));
            if (found < 0) continue;
            this.waiters = this.waiters.filter((entry) => entry !== waiter);
            clearTimeout(waiter.timer);
            waiter.resolve(this.events.splice(found, 1)[0]);
        }
    }
}

function versionOf(name, from) {
    let directory;
    try {
        directory = dirname(from.resolve(`${name}/package.json`));
        return JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).version;
    } catch {
        directory = dirname(from.resolve(name));
    }
    for (;;) {
        try {
            const parsed = JSON.parse(readFileSync(join(directory, "package.json"), "utf8"));
            if (parsed.name === name) return parsed.version;
        } catch {
            // keep walking up to the package root
        }
        const parent = dirname(directory);
        if (parent === directory) return "unknown";
        directory = parent;
    }
}

async function main(run) {
    const app = await buildPilotCore(run);
    const load = createRequire(join(app, "package.json"));
    const dist = join(app, "dist", "src", "system", "managed-content");
    ({ ManagedContentStore } = load(join(dist, "managed-content.store.js")));
    ({ ManagedContentEngine } = load(join(dist, "managed-content.engine.js")));
    ({ ManagedContentError } = load(join(dist, "managed-content.errors.js")));
    ({ SINGLETON_RECORD_KEY } = load(join(dist, "managed-content.types.js")));

    const database = join(run, "content", "managed-content.sqlite");
    await mkdir(dirname(database), { recursive: true, mode: 0o700 });
    let store = new ManagedContentStore({ database, load });
    await store.open();
    let engine = new ManagedContentEngine({ store, languages, cursorSecret: SECRET });
    const sql = (text, params) => tagged(store)(text, params);
    const env = { PATH: process.env.PATH, MOSAIC_PILOT_APP: app, MOSAIC_CONTENT_DB: database, MOSAIC_CONTENT_CURSOR_SECRET: SECRET };
    const workers = [];

    try {
        // ---- 版本 ----
        const fromCore = createRequire(join(coreRoot, "package.json"));
        const fromSqlite = createRequire(fromCore.resolve("@payloadcms/db-sqlite"));
        const sqlite = await store.raw().get(sql("select sqlite_version() as version"));
        console.log(
            `版本：node ${process.version} · payload ${versionOf("payload", fromCore)} · @payloadcms/db-sqlite ${versionOf("@payloadcms/db-sqlite", fromCore)} · ` +
                `@libsql/client ${versionOf("@libsql/client", fromSqlite)} · libsql ${versionOf("libsql", createRequire(fromSqlite.resolve("@libsql/client")))} · ` +
                `drizzle-orm ${versionOf("drizzle-orm", fromSqlite)} · SQLite ${sqlite.version}`,
        );

        // ---- E0 多进程各开一条连接 ----
        workers.push(...(await Promise.all([0, 1, 2, 3, 4, 5].map((index) => Worker.start(index, env)))));
        pass("E0 多进程打开同一内容库", "父进程 + 6 个子进程各持一条独立连接，随后同时打开没有覆盖彼此的表结构");

        // ---- E1 复合唯一键 ----
        {
            const key = "activity-settings";
            await engine.createModel({ scope: SITE, definition: definition("singleton", key, [NOTE]) });
            await engine.createModel({ scope: EVENTS, definition: definition("singleton", key, [NOTE]) });
            await rejects(() => engine.createModel({ scope: SITE, definition: definition("singleton", key, [NOTE]) }), 409, "CONTENT_MODEL_EXISTS");
            const stamp = now();
            const duplicateModel = (scope, modelKey) =>
                workers[0].call("raw.run", {
                    sql: "insert into managed_models (owner_kind, owner_key, model_key, status, is_public, access_mode, definition_revision, candidate_revision, declared_version, declared_digest, candidate, active, created_at, updated_at) values (?, ?, ?, 'candidate', 0, 'inherit', 0, 1, null, null, '{}', null, ?, ?)",
                    params: [scope.kind, scope.key, modelKey, stamp, stamp],
                });
            await assert.rejects(duplicateModel(SITE, key), (error) => /UNIQUE constraint failed/.test(error.message));
            await assert.rejects(duplicateModel(EVENTS, key), (error) => /UNIQUE constraint failed/.test(error.message));
            const active = await engine.activateModel({ scope: SITE, modelKey: key, expectedCandidateRevision: 1 });
            const singleton = { scope: SITE, modelKey: key, recordKey: SINGLETON_RECORD_KEY, visible: false, expectedDefinitionRevision: active.definitionRevision };
            const content = (note) => JSON.stringify({ shared: { note }, localized: {} });
            assert.equal(await store.insertRecord({ ...singleton, content: content("first") }), 1);
            assert.equal(await store.insertRecord({ ...singleton, content: content("second") }), 0);
            await assert.rejects(
                workers[1].call("raw.run", {
                    sql: "insert into managed_records (model_id, record_key, revision, visible, archived, content, created_at, updated_at) values (?, ?, 1, 0, 0, '{}', ?, ?)",
                    params: [modelId(SITE, key), SINGLETON_RECORD_KEY, stamp, stamp],
                }),
                (error) => /UNIQUE constraint failed/.test(error.message),
            );
            await engine.createModel({ scope: SITE, definition: definition("singleton", "second-singleton", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "second-singleton", expectedCandidateRevision: 1 });
            assert.equal(await store.insertRecord({ scope: SITE, modelKey: "second-singleton", recordKey: SINGLETON_RECORD_KEY, visible: false, content: "{}", expectedDefinitionRevision: 1 }), 1);
            assert.equal(await store.upsertGrant({ scope: EVENTS, modelKey: "", subjectType: "role", subjectId: "7", actions: JSON.stringify(["define"]) }), true);
            assert.equal(await store.upsertGrant({ scope: EVENTS, modelKey: "", subjectType: "role", subjectId: "7", actions: JSON.stringify(["manage"]) }), true);
            const grants = (await store.listGrants(EVENTS)).filter((grant) => grant.modelKey === "" && grant.subjectId === "7");
            assert.equal(grants.length, 1);
            assert.deepEqual(typeof grants[0].actions === "string" ? JSON.parse(grants[0].actions) : grants[0].actions, ["manage"]);
            pass("E1 复合唯一键", "模型 (作用域, 模型键) 与记录 (模型, 记录键) 的重复写入在库端被 UNIQUE 约束拒绝，同一记录键可以出现在另一个模型里；授权按五个字段 upsert 为一行");
        }

        // ---- E1b 同一进程里的多个实例 ----
        // Payload 把实例缓存在进程级 Map 里（键缺省为 "default"）：两个实例如果共用缓存键，后打开的会拿到对方的实例、连着对方的库。
        {
            const other = join(run, "other", "managed-content.sqlite");
            await mkdir(dirname(other), { recursive: true, mode: 0o700 });
            const second = new ManagedContentStore({ database: other, load });
            await second.open();
            const otherEngine = () => new ManagedContentEngine({ store: second, languages, cursorSecret: SECRET });
            await engine.createModel({ scope: SITE, definition: definition("multiple", "only-in-main", [NOTE]) });
            await otherEngine().createModel({ scope: SITE, definition: definition("multiple", "only-in-other", [NOTE]) });
            const keysOf = (rows) => rows.map((row) => row.modelKey);
            assert.deepEqual(keysOf(await engine.rows(SITE)), ["activity-settings", "only-in-main", "second-singleton"]);
            assert.deepEqual(keysOf(await otherEngine().rows(SITE)), ["only-in-other"]);
            await second.close();
            await second.open();
            assert.deepEqual(keysOf(await otherEngine().rows(SITE)), ["only-in-other"]);
            await second.close();
            pass("E1b 同一进程里的多个实例", "同一进程里先后打开的两个实例各连各的库，写入互不串库；同一个实例销毁之后可以重新打开并读回原数据");
        }

        // ---- E2 单条保留键的创建竞争 ----
        {
            const race = (modelKey) => ({ scope: SITE, modelKey, recordKey: SINGLETON_RECORD_KEY, visible: false, content: "{}", expectedDefinitionRevision: 1 });
            const ready = async (modelKey) => {
                await engine.createModel({ scope: SITE, definition: definition("singleton", modelKey, [NOTE]) });
                await engine.activateModel({ scope: SITE, modelKey, expectedCandidateRevision: 1 });
            };
            await ready("race-in-process");
            const local = await Promise.all(Array.from({ length: 16 }, () => store.insertRecord(race("race-in-process"))));
            assert.equal(sum(local), 1);
            await ready("race-process");
            await Promise.all(workers.map((worker) => worker.arm("store", { method: "insertRecord", args: [race("race-process")] })));
            workers.forEach((worker) => worker.go());
            const stored = await Promise.all(workers.map((worker) => worker.event("race", undefined, 60000)));
            assert.ok(stored.every((event) => event.ok));
            assert.equal(stored.filter((event) => event.result === 1).length, 1);
            await ready("race-engine");
            await Promise.all(
                workers.map((worker, index) =>
                    worker.arm("engine", { method: "saveRecord", args: [{ scope: SITE, modelKey: "race-engine", patch: { shared: { note: `worker-${index}` } }, expectedDefinitionRevision: 1 }] }),
                ),
            );
            workers.forEach((worker) => worker.go());
            const saved = await Promise.all(workers.map((worker) => worker.event("race", undefined, 60000)));
            const winners = saved.filter((event) => event.ok);
            assert.equal(winners.length, 1, JSON.stringify(saved.filter((event) => !event.ok).map((event) => event.error)));
            assert.equal(winners[0].result.outcome, "created");
            const codes = new Set(saved.filter((event) => !event.ok).map((event) => event.error.failureCode));
            assert.ok([...codes].every((code) => code === "CONTENT_REVISION_CONFLICT" || code === "CONTENT_RECORD_CONFLICT"));
            const record = (await engine.getRecord({ scope: SITE, modelKey: "race-engine", recordKey: SINGLETON_RECORD_KEY })).record;
            assert.equal(record.values.shared.note, `worker-${winners[0].index}`);
            assert.equal(record.revision, 1);
            pass(
                "E2 单条保留键的创建竞争",
                `单连接 16 次并发写入只有 1 次生效；${workers.length} 个进程同时放行只有 1 个报告写入；经引擎保存只有 1 个 created，其余 409（${[...codes].join(" / ")}），落盘值取自唯一成功者`,
            );
        }

        // ---- E3 记录修订比较并交换 ----
        {
            await engine.createModel({ scope: SITE, definition: definition("multiple", "cas", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "cas", expectedCandidateRevision: 1 });
            assert.equal(await store.insertRecord({ scope: SITE, modelKey: "cas", recordKey: "k", visible: true, content: "{}", expectedDefinitionRevision: 1 }), 1);
            const update = (expectedRevision, note) => ({ scope: SITE, modelKey: "cas", recordKey: "k", expectedRevision, expectedDefinitionRevision: 1, content: JSON.stringify({ shared: { note }, localized: {} }) });
            const read = () => store.findRecord({ scope: SITE, modelKey: "cas", recordKey: "k", definitionRevision: 1, requireActive: false });
            const local = await Promise.all([store.updateRecord(update(1, "a")), store.updateRecord(update(1, "b"))]);
            assert.equal(sum(local), 1);
            assert.equal((await read()).revision, 2);
            const pair = [workers[0], workers[1]];
            await Promise.all(pair.map((worker, index) => worker.arm("store", { method: "updateRecord", args: [update(2, index === 0 ? "c" : "d")] })));
            pair.forEach((worker) => worker.go());
            const raced = await Promise.all(pair.map((worker) => worker.event("race", undefined, 60000)));
            assert.ok(raced.every((event) => event.ok));
            assert.equal(raced.filter((event) => event.result === 1).length, 1);
            const record = await read();
            assert.equal(record.revision, 3);
            assert.ok(["c", "d"].includes(record.content.shared.note));
            pass("E3 记录修订比较并交换", `两个进程带同一 expectedRevision=2 同时放行，只有 1 个影响 1 行，修订 1 → 2 → 3，终值 ${record.content.shared.note}`);
        }

        // ---- E4 模型与记录之间的原子性 ----
        {
            await engine.createModel({ scope: SITE, definition: definition("multiple", "atomic", [NOTE]) });
            let atomic = await engine.activateModel({ scope: SITE, modelKey: "atomic", expectedCandidateRevision: 1 });
            const ATOMIC = { scope: SITE, modelKey: "atomic" };
            const current = async (recordKey) => (await engine.getRecord({ ...ATOMIC, recordKey })).record;
            const save = (recordKey, note, expectedRevision, baseline) =>
                engine.saveRecord({ ...ATOMIC, recordKey, patch: { shared: { note } }, expectedDefinitionRevision: baseline, ...(expectedRevision === undefined ? {} : { expectedRevision }) });
            assert.equal((await save("r1", "seed", undefined, atomic.definitionRevision)).outcome, "created");
            /** 引擎「已读完、尚未写入」的窗口：读完记录后先让另一条连接提交 action，再把旧读数交还给引擎。 */
            const withWindow = (action) => {
                let pending = true;
                return new ManagedContentEngine({
                    store: new Proxy(store, {
                        get(target, property) {
                            if (property !== "findRecord") {
                                const value = Reflect.get(target, property, target);
                                return typeof value === "function" ? value.bind(target) : value;
                            }
                            return async (input) => {
                                const row = await target.findRecord(input);
                                if (pending) {
                                    pending = false;
                                    await action(input, row);
                                }
                                return row;
                            };
                        },
                    }),
                    languages,
                    cursorSecret: SECRET,
                });
            };
            const deactivate = () => workers[2].call("engine", { method: "deactivateModel", args: [ATOMIC] });
            const reactivate = async () => {
                atomic = await engine.activateModel({ ...ATOMIC, expectedCandidateRevision: atomic.candidateRevision });
            };
            const inFlight = (note) => withWindow(deactivate).saveRecord(note);

            // W1 窗口内模型被停用：更新路径与创建路径都落空
            let before = await current("r1");
            await rejects(() => inFlight({ ...ATOMIC, recordKey: "r1", patch: { shared: { note: "in-flight" } }, expectedRevision: before.revision, expectedDefinitionRevision: atomic.definitionRevision }), 409, "CONTENT_MODEL_NOT_ACTIVE");
            assert.deepEqual(await current("r1"), before);
            await reactivate();
            await rejects(() => inFlight({ ...ATOMIC, recordKey: "s1", patch: { shared: { note: "in-flight" } }, expectedDefinitionRevision: atomic.definitionRevision }), 409, "CONTENT_MODEL_NOT_ACTIVE");
            assert.equal(await current("s1"), null);
            await reactivate();

            // W2 窗口内换了生效定义：旧基线落空，新字段没有写进旧记录
            const oldBaseline = atomic.definitionRevision;
            const redefine = async () => {
                await workers[2].call("engine", {
                    method: "replaceCandidate",
                    args: [{ ...ATOMIC, definition: definition("multiple", "atomic", [NOTE, field("extra", "text")]), expectedCandidateRevision: atomic.candidateRevision }],
                });
                await workers[2].call("engine", { method: "activateModel", args: [{ ...ATOMIC, expectedCandidateRevision: atomic.candidateRevision + 1 }] });
            };
            before = await current("r1");
            await rejects(() => withWindow(redefine).saveRecord({ ...ATOMIC, recordKey: "r1", patch: { shared: { note: "in-flight" } }, expectedRevision: before.revision, expectedDefinitionRevision: oldBaseline }), 409, "CONTENT_REVISION_CONFLICT");
            atomic = await engine.getModel(SITE, "atomic");
            assert.equal(atomic.definitionRevision, oldBaseline + 1);
            assert.deepEqual(await current("r1"), before);
            await rejects(() => save("r1", "stale-baseline", before.revision, oldBaseline), 409, "CONTENT_REVISION_CONFLICT");
            assert.equal((await save("r1", "new-baseline", before.revision, atomic.definitionRevision)).outcome, "updated");

            // W3 窗口内另一个写入者改了同一条记录
            before = await current("r1");
            const otherWriter = () =>
                workers[2].call("engine", {
                    method: "saveRecord",
                    args: [{ ...ATOMIC, recordKey: "r1", patch: { shared: { note: "other-writer" } }, expectedRevision: before.revision, expectedDefinitionRevision: atomic.definitionRevision }],
                });
            const w3 = await rejects(() => withWindow(otherWriter).saveRecord({ ...ATOMIC, recordKey: "r1", patch: { shared: { note: "in-flight" } }, expectedRevision: before.revision, expectedDefinitionRevision: atomic.definitionRevision }), 409, "CONTENT_REVISION_CONFLICT");
            assert.equal(w3.details.revision, before.revision + 1);
            assert.equal((await current("r1")).values.shared.note, "other-writer");
            assert.equal((await current("r1")).revision, before.revision + 1);

            // W4 对照组：同一交错，写入语句不带守护条件
            before = await current("r1");
            await deactivate();
            const unguarded = await store.raw().run(
                sql("update managed_records set content = ?, revision = revision + 1, updated_at = ? where model_id = ? and record_key = ? and revision = ?", [
                    JSON.stringify({ shared: { note: "unguarded" }, localized: {} }),
                    now(),
                    modelId(SITE, "atomic"),
                    "r1",
                    before.revision,
                ]),
            );
            assert.equal(unguarded, 1);

            // 提交顺序一：先停用、后写入
            before = await current("r1");
            await rejects(() => save("r1", "after-disable", before.revision, atomic.definitionRevision), 409, "CONTENT_MODEL_NOT_ACTIVE");
            assert.deepEqual(await current("r1"), before);

            // 提交顺序二：先写入、后停用
            await reactivate();
            const written = await save("r1", "before-disable", before.revision, atomic.definitionRevision);
            assert.equal(written.outcome, "updated");
            const disabledBaseline = atomic.definitionRevision;
            await engine.deactivateModel(ATOMIC);
            assert.equal((await current("r1")).values.shared.note, "before-disable");
            assert.equal((await current("r1")).revision, written.record.revision);

            // 重新启用后，停用前的基线依旧被拒
            await reactivate();
            await rejects(() => save("r1", "old-baseline", written.record.revision, disabledBaseline), 409, "CONTENT_REVISION_CONFLICT");
            assert.equal((await save("r1", "fresh-baseline", written.record.revision, atomic.definitionRevision)).outcome, "updated");

            // W5 过期的读快照：显式事务里先读模型，另一条连接停用并提交，再在旧快照里写入。
            // 带守护条件与不带守护条件各试一次：前者是引擎的写入形状，后者说明拒绝来自哪里。
            // 引擎不发显式事务；这里显式开启，是为了回答「SQLite 能不能在同一条语句里比较模型与记录基线」。
            before = await current("r1");
            const baseline = atomic.definitionRevision;
            let raw = store.raw();
            const staleAttempts = [];
            const snapshotRead = () => raw.get(sql("select status, definition_revision from managed_models where owner_kind = ? and owner_key = ? and model_key = ?", ["site", "site", "atomic"]));
            for (const [label, statement, params] of [
                [
                    "带守护条件",
                    "update managed_records set revision = revision + 1, updated_at = ? where model_id = ? and record_key = ? and revision = ? and exists (select 1 from managed_models m where m.owner_kind = ? and m.owner_key = ? and m.model_key = ? and m.definition_revision = ? and m.status = 'active')",
                    [now(), modelId(SITE, "atomic"), "r1", before.revision, "site", "site", "atomic", baseline],
                ],
                ["不带守护条件", "update managed_records set revision = revision + 1, updated_at = ? where model_id = ? and record_key = ? and revision = ?", [now(), modelId(SITE, "atomic"), "r1", before.revision]],
            ]) {
                await raw.run(sql("begin"));
                await snapshotRead();
                await deactivate();
                let outcome;
                try {
                    outcome = `返回影响 ${await raw.run(sql(statement, params))} 行`;
                } catch (error) {
                    outcome = `被拒绝（${error.failureCode ?? error.code ?? error.message}）`;
                }
                await raw.run(sql("rollback")).catch(() => undefined);
                assert.deepEqual(await current("r1"), before);
                // 锁定的 libsql 0.4.7 不复位这条被拒绝的语句：ROLLBACK 之后这条连接多半仍停在旧快照上（读数是过期的），
                // 要等垃圾回收或重开连接才恢复。这里如实记录读到什么，然后重开连接再继续。
                const pinned = (await snapshotRead()).status === "active";
                await store.close();
                await store.open();
                raw = store.raw();
                assert.equal((await snapshotRead()).status, "disabled");
                staleAttempts.push(`${label}的语句${outcome}；ROLLBACK 后这条连接${pinned ? "仍停在旧快照（读到过期的 status=active）" : "已回到最新快照"}，重开连接后读到 status=disabled`);
                await reactivate();
            }
            assert.ok(staleAttempts.every((text) => /被拒绝/.test(text)), JSON.stringify(staleAttempts));
            pass(
                "E4 模型与记录之间的原子性",
                `W1 停用 → CONTENT_MODEL_NOT_ACTIVE；W2 换定义 → CONTENT_REVISION_CONFLICT（定义修订 ${oldBaseline} → ${oldBaseline + 1}）；W3 并发改写 → CONTENT_REVISION_CONFLICT；` +
                    `W4 对照组（无守护条件）在已停用的模型上写入了 ${unguarded} 行；两个提交顺序与重新启用后的旧基线均符合；` +
                    `W5 过期读快照里${staleAttempts.join("；")}`,
            );
        }

        // ---- E5 多进程压力 ----
        {
            await engine.createModel({ scope: SITE, definition: definition("multiple", "stress", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "stress", expectedCandidateRevision: 1 });
            const STRESS = { scope: SITE, modelKey: "stress" };
            const keys = ["k1", "k2", "k3", "k4"];
            for (const recordKey of keys) {
                assert.equal(await store.insertRecord({ ...STRESS, recordKey, visible: true, content: JSON.stringify({ shared: { note: "seed" }, localized: {} }), expectedDefinitionRevision: 1 }), 1);
            }
            const milliseconds = 3000;
            const racers = workers.slice(0, 4);
            const running = racers.map((worker) => worker.call("stress", { ...STRESS, keys, milliseconds, think: 1 }, 120000));
            let toggles = 0;
            const until = Date.now() + milliseconds - 200;
            while (Date.now() < until) {
                await engine.deactivateModel(STRESS);
                await delay(30);
                await engine.activateModel({ ...STRESS, expectedCandidateRevision: 1 });
                await delay(30);
                toggles += 1;
            }
            const reports = await Promise.all(running);
            const allowed = new Set(["CONTENT_MODEL_NOT_ACTIVE", "CONTENT_REVISION_CONFLICT", "CONTENT_RECORD_CONFLICT", "MODEL_NOT_ACTIVE_AT_READ"]);
            const failures = {};
            for (const report of reports) {
                for (const [code, count] of Object.entries(report.failures)) {
                    assert.ok(allowed.has(code), `unexpected failure ${code}`);
                    failures[code] = (failures[code] ?? 0) + count;
                }
            }
            assert.ok(Object.keys(failures).length > 0, "the toggle loop should have produced some rejected writes");
            const revision = (await engine.getModel(SITE, "stress")).definitionRevision;
            const perRecord = [];
            for (const recordKey of keys) {
                const row = await store.findRecord({ ...STRESS, recordKey, definitionRevision: revision, requireActive: false });
                const acknowledged = reports.flatMap((report) => report.acknowledged[recordKey] ?? []);
                const updates = sum(reports.map((report) => report.updated[recordKey] ?? 0));
                assert.equal(acknowledged.length, updates);
                assert.equal(row.revision, 1 + updates);
                assert.ok(acknowledged.includes(row.content.shared.note));
                assert.equal(sum(reports.map((report) => report.created[recordKey] ?? 0)), 0);
                perRecord.push(`${recordKey} 修订 ${row.revision}`);
            }
            pass(
                "E5 多进程压力",
                `${reports.length} 个进程共 ${sum(reports.map((report) => report.attempts))} 次尝试，期间停用/启用 ${toggles} 次；每条记录 revision == 1 + 回执的更新数（${perRecord.join("，")}），终值来自已回执的写入；` +
                    `被拒 ${Object.entries(failures)
                        .map(([code, count]) => `${code} ${count}`)
                        .join("，")}`,
            );
        }

        // ---- E6 故障注入后重启 ----
        {
            await engine.createModel({ scope: SITE, definition: definition("multiple", "failing", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "failing", expectedCandidateRevision: 1 });
            await engine.saveRecord({ scope: SITE, modelKey: "failing", recordKey: "f1", patch: { shared: { note: "stable" } }, expectedDefinitionRevision: 1 });
            await engine.createModel({ scope: SITE, definition: definition("multiple", "failing-activation", [NOTE]) });
            const snapshot = async () => ({
                models: await store.raw().all(sql("select * from managed_models order by id")),
                records: await store.raw().all(sql("select * from managed_records order by id")),
            });
            const before = await snapshot();
            await store.raw().run(sql("create trigger experiment_block_insert before insert on managed_records begin select raise(abort, 'experiment: record insert blocked'); end"));
            await store.raw().run(sql("create trigger experiment_block_update before update on managed_records begin select raise(abort, 'experiment: record update blocked'); end"));
            await store.raw().run(
                sql("create trigger experiment_block_activation before update on managed_models when new.status = 'active' begin select raise(abort, 'experiment: activation blocked'); end"),
            );
            const blocked = [];
            const expectBlocked = async (work, pattern) => {
                try {
                    await work();
                } catch (error) {
                    assert.match(chainText(error), pattern);
                    blocked.push(chainText(error));
                    return;
                }
                throw new Error("injected failure did not surface");
            };
            await expectBlocked(() => engine.saveRecord({ scope: SITE, modelKey: "failing", recordKey: "f2", patch: { shared: { note: "never-lands" } }, expectedDefinitionRevision: 1 }), /experiment: record insert blocked/);
            await expectBlocked(
                () => engine.saveRecord({ scope: SITE, modelKey: "failing", recordKey: "f1", patch: { shared: { note: "never-lands" } }, expectedRevision: 1, expectedDefinitionRevision: 1 }),
                /experiment: record update blocked/,
            );
            await expectBlocked(() => engine.activateModel({ scope: SITE, modelKey: "failing-activation", expectedCandidateRevision: 1 }), /experiment: activation blocked/);
            for (const trigger of ["experiment_block_insert", "experiment_block_update", "experiment_block_activation"]) await store.raw().run(sql(`drop trigger if exists ${trigger}`));

            // 重启：关掉这条连接换一条新的；再让另一个进程独立读一遍
            await store.close();
            store = new ManagedContentStore({ database, load });
            await store.open();
            engine = new ManagedContentEngine({ store, languages, cursorSecret: SECRET });
            assert.deepEqual(await snapshot(), before);
            const seen = await workers[3].call("raw.all", { sql: "select count(*) as total from managed_records where model_id = ?", params: [modelId(SITE, "failing")] });
            assert.equal(Number(seen[0].total), 1);
            pass("E6 故障注入后重启无部分写入", `3 条语句被触发器中止（${blocked.length} 个错误按预期抛出）；换新连接重启后两张表的全部行与注入前逐字节相同，另一个进程读到的记录数仍是 ${seen[0].total}`);
        }

        // ---- E7 写入进程被强杀后重启 ----
        {
            await engine.createModel({ scope: SITE, definition: definition("singleton", "crash", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "crash", expectedCandidateRevision: 1 });
            const rounds = [];
            for (let round = 1; round <= 3; round += 1) {
                const worker = await Worker.start(10 + round, env);
                workers.push(worker);
                const envelope = await engine.getRecord({ scope: SITE, modelKey: "crash", recordKey: SINGLETON_RECORD_KEY });
                const start = (envelope.record?.revision ?? 0) + 1;
                worker.call("crashSequence", { scope: SITE, modelKey: "crash", field: "note", from: start }, 120000).catch(() => undefined);
                await worker.event("ack", (event) => event.sequence >= start + 2 + Math.floor(Math.random() * 8), 60000);
                await delay(Math.floor(Math.random() * 15));
                worker.child.kill("SIGKILL");
                await once(worker.child, "exit");
                const intent = Math.max(0, ...worker.events.filter((event) => event.type === "intent").map((event) => event.sequence));
                const ack = Math.max(0, ...worker.events.filter((event) => event.type === "ack").map((event) => event.sequence));
                const integrity = await store.raw().get(sql("pragma integrity_check"));
                const record = (await engine.getRecord({ scope: SITE, modelKey: "crash", recordKey: SINGLETON_RECORD_KEY })).record;
                assert.equal(integrity.integrity_check, "ok");
                assert.equal(record.values.shared.note, `seq-${record.revision}`);
                assert.ok(record.revision >= ack && record.revision <= intent, `revision ${record.revision} outside [ack ${ack}, intent ${intent}]`);
                rounds.push(`第 ${round} 次最后回执 ${ack}、最后意图 ${intent}、落盘 seq-${record.revision}`);
            }
            pass("E7 写入进程被 SIGKILL 后重启", `${rounds.join("；")}；三次 integrity_check 均为 ok，落盘内容与修订号一致，且落在 [最后回执, 最后意图] 内（完整前缀）`);
        }

        // ---- E8 库端筛选、分页、游标、显隐与归档 ----
        {
            const tracks = ["a", "b", "c"];
            const speakerFields = [
                field("name", "text", { localized: true, required: true, public: true }),
                field("track", "select", { required: true, public: true, filterable: true, options: tracks.map((key) => ({ key, label: language(key) })) }),
                field("internalNote", "textarea"),
                field("rating", "number", { public: true }),
            ];
            const SPEAKERS = { scope: EVENTS, modelKey: "speakers" };
            await engine.createModel({ scope: EVENTS, definition: definition("multiple", "speakers", speakerFields) });
            let speakers = await engine.activateModel({ ...SPEAKERS, expectedCandidateRevision: 1 });
            await engine.setModelAccess({ ...SPEAKERS, isPublic: true });
            const ids = Array.from({ length: 60 }, (_, index) => `s-${String(index + 1).padStart(3, "0")}`);
            const trackOf = Object.fromEntries(ids.map((recordKey, index) => [recordKey, tracks[index % 3]]));
            const hidden = new Set(["s-007", "s-023", "s-041"]);
            const archived = new Set(["s-030"]);
            const expectedKeys = (track) => ids.filter((recordKey) => (track === undefined || trackOf[recordKey] === track) && !hidden.has(recordKey) && !archived.has(recordKey));
            for (const [index, recordKey] of ids.entries()) {
                await engine.saveRecord({
                    ...SPEAKERS,
                    recordKey,
                    expectedDefinitionRevision: speakers.definitionRevision,
                    patch: {
                        shared: { track: trackOf[recordKey], internalNote: `private ${recordKey}`, rating: index % 5 },
                        localized: { "en-US": { name: `Speaker ${index + 1}` }, ...(index % 4 === 0 ? {} : { "zh-CN": { name: `讲师 ${index + 1}` } }) },
                    },
                });
                if (!hidden.has(recordKey) && !archived.has(recordKey)) await engine.markRecord({ ...SPEAKERS, recordKey, expectedRevision: 1, visible: true });
            }
            await engine.markRecord({ ...SPEAKERS, recordKey: "s-030", expectedRevision: 1, archive: true });

            const walk = async (page) => {
                const keys = [], sizes = [], items = [];
                let cursor;
                do {
                    const result = await page(cursor);
                    keys.push(...result.items.map((item) => item.recordKey));
                    sizes.push(result.items.length);
                    items.push(...result.items);
                    cursor = result.nextCursor ?? undefined;
                } while (cursor);
                return { keys, sizes, items };
            };
            const adminPage = (query) => engine.listRecords({ ...SPEAKERS, query });
            const publicPage = (locale, query) => engine.listPublic({ ...SPEAKERS, locale, query });

            const admin = await walk((cursor) => adminPage({ track: "b", limit: "10", ...(cursor ? { cursor } : {}) }));
            assert.deepEqual(admin.keys, expectedKeys("b"));
            assert.equal(admin.sizes.length, Math.ceil(expectedKeys("b").length / 10));
            assert.ok(admin.sizes.slice(0, -1).every((size) => size === 10));
            const counted = await store.raw().get(
                sql("select count(*) as total from managed_records r where r.model_id = ? and r.visible = 1 and r.archived = 0 and json_extract(r.content, '$.shared.track') = ?", [modelId(EVENTS, "speakers"), "b"]),
            );
            assert.equal(Number(counted.total), expectedKeys("b").length);
            pass("E8a 库端先筛选后分页", `track=b 命中 ${expectedKeys("b").length} 条（库端计数 ${counted.total}），${admin.sizes.length} 页每页都是满的匹配项（${admin.sizes.join("+")}），非匹配项穿插其间；按记录键升序稳定`);

            const zh = await walk((cursor) => publicPage("zh-CN", { track: "b", limit: "10", ...(cursor ? { cursor } : {}) }));
            const en = await walk((cursor) => publicPage("en-US", { track: "b", limit: "10", ...(cursor ? { cursor } : {}) }));
            assert.deepEqual(zh.keys, expectedKeys("b"));
            assert.deepEqual(en.keys, zh.keys);
            for (const item of zh.items) {
                const index = Number(item.recordKey.slice(2)) - 1;
                assert.equal(item.data.track, "b");
                assert.equal(item.data.internalNote, undefined);
                assert.equal(item.data.name, index % 4 === 0 ? `Speaker ${index + 1}` : `讲师 ${index + 1}`);
                assert.equal(item.fieldLocales.name, index % 4 === 0 ? "en-US" : "zh-CN");
            }
            pass("E8b 公开投影与缺译回退", `公开列表不含私有字段 internalNote；缺中文的记录回退英文并报告 fieldLocales.name=en-US；回退值只用于显示——两种语言下 track=b 的命中集合相同`);

            const first = await adminPage({ track: "b", limit: "5" });
            const firstPublic = await publicPage("zh-CN", { track: "b", limit: "5" });
            assert.ok(first.nextCursor && firstPublic.nextCursor);
            const cursor = first.nextCursor;
            const tampered = `${cursor.slice(0, -2)}${cursor.endsWith("AA") ? "BB" : "AA"}`;
            const rejectCursor = (work) => rejects(work, 400, "CONTENT_CURSOR_INVALID");
            await rejectCursor(() => adminPage({ track: "b", limit: "5", cursor: tampered }));
            await rejectCursor(() => adminPage({ track: "c", limit: "5", cursor }));
            await rejectCursor(() => adminPage({ track: "b", limit: "5", state: "hidden", cursor }));
            await rejectCursor(() => engine.listRecords({ scope: SITE, modelKey: "stress", query: { cursor } }));
            await rejectCursor(() => publicPage("en-US", { track: "b", limit: "5", cursor: firstPublic.nextCursor }));
            speakers = await engine.getModel(EVENTS, "speakers");
            await engine.replaceCandidate({ ...SPEAKERS, definition: definition("multiple", "speakers", [...speakerFields, field("later", "text", { public: true })]), expectedCandidateRevision: speakers.candidateRevision });
            await engine.activateModel({ ...SPEAKERS, expectedCandidateRevision: speakers.candidateRevision + 1 });
            await rejectCursor(() => adminPage({ track: "b", limit: "5", cursor }));
            await rejectCursor(() => publicPage("zh-CN", { track: "b", limit: "5", cursor: firstPublic.nextCursor }));
            const kept = (await engine.getRecord({ ...SPEAKERS, recordKey: "s-001" })).record;
            assert.equal(kept.values.shared.track, "a");
            assert.equal(kept.values.shared.later, undefined);
            pass("E8c 游标边界", "被篡改、换筛选、换状态、换模型、换语言、定义变更之后的旧游标一律 400 CONTENT_CURSOR_INVALID；新增可选字段后原记录的值保持不变");

            const visible = await walk((cursor) => adminPage({ limit: "50", ...(cursor ? { cursor } : {}) }));
            assert.deepEqual(visible.keys, expectedKeys());
            assert.deepEqual(
                (await adminPage({ state: "hidden" })).items.map((item) => item.recordKey).sort(),
                [...hidden].sort(),
            );
            assert.deepEqual(
                (await adminPage({ state: "archived" })).items.map((item) => item.recordKey),
                ["s-030"],
            );
            assert.equal((await walk((cursor) => adminPage({ state: "all", limit: "50", ...(cursor ? { cursor } : {}) }))).keys.length, ids.length);
            assert.deepEqual((await walk((cursor) => publicPage("en-US", { limit: "50", ...(cursor ? { cursor } : {}) }))).keys, expectedKeys());
            assert.deepEqual(await engine.readPublic({ ...SPEAKERS, locale: "en-US", recordKey: "s-007" }), { status: "missing" });
            assert.deepEqual(await engine.readPublic({ ...SPEAKERS, locale: "en-US", recordKey: "s-030" }), { status: "missing" });
            assert.equal((await engine.readPublic({ ...SPEAKERS, locale: "en-US", recordKey: "s-001" })).status, "ready");
            pass("E8d 隐藏与归档", `可见 ${expectedKeys().length} 条、隐藏 ${hidden.size} 条、归档 ${archived.size} 条；隐藏与归档记录不出现在可见列表和公开接口（同一个缺省结果），state=all 仍能列出全部 ${ids.length} 条`);

            const rejectFilter = (query) => rejects(() => adminPage(query), 400, "CONTENT_FILTER_INVALID");
            await rejectFilter({ "rating[gte]": "3" });
            await rejectFilter({ rating: "3" });
            await rejectFilter({ name: "Speaker" });
            await rejectFilter({ internalNote: "private s-001" });
            await rejectFilter({ sort: "track" });
            await rejectFilter({ unknown: "x" });
            await rejectFilter({ "filter[track]": "a" });
            await rejectFilter({ track: "d" });
            await rejects(() => publicPage("en-US", { sort: "track" }), 400, "CONTENT_FILTER_INVALID");
            await rejects(() => publicPage("fr-FR", {}), 400, "CONTENT_LOCALE_INVALID");
            await rejects(() => adminPage({ limit: "51" }), 400, "CONTENT_INPUT_INVALID");
            await rejects(() => adminPage({ limit: "0" }), 400, "CONTENT_INPUT_INVALID");
            await rejects(() => adminPage({ state: "deleted" }), 400, "CONTENT_INPUT_INVALID");
            pass("E8e 不支持的筛选与排序明确拒绝", "数值范围、按语言字段、私有字段、排序、未知键、filter[...] 形式、未知枚举值 → 400 CONTENT_FILTER_INVALID；未启用语言与越界的 limit/state → 400");

            await engine.setModelAccess({ ...SPEAKERS, isPublic: false });
            assert.equal(await engine.readPublic({ ...SPEAKERS, locale: "en-US", recordKey: "s-001" }), null);
            assert.equal(await publicPage("en-US", {}), null);
            await engine.createModel({ scope: SITE, definition: definition("multiple", "empty-list", [NOTE]) });
            await engine.activateModel({ scope: SITE, modelKey: "empty-list", expectedCandidateRevision: 1 });
            assert.equal(await engine.readPublic({ scope: SITE, modelKey: "empty-list", locale: "en-US" }), null);
            await engine.setModelAccess({ scope: SITE, modelKey: "empty-list", isPublic: true });
            assert.deepEqual(await engine.listPublic({ scope: SITE, modelKey: "empty-list", locale: "en-US", query: {} }), { status: "ready", items: [], nextCursor: null });
            await engine.setModelAccess({ scope: SITE, modelKey: "activity-settings", isPublic: true });
            // E1 用裸存储层插入的这条单条是隐藏的：绕过引擎被隐藏的单条，公开之后仍是缺省结果。
            assert.deepEqual(await engine.readPublic({ scope: SITE, modelKey: "activity-settings", locale: "en-US" }), { status: "missing" });
            // 单条没有显隐操作：经引擎首次填写即视为可见。
            await engine.createModel({ scope: SITE, definition: definition("singleton", "filled-singleton", [NOTE]) });
            const filled = await engine.activateModel({ scope: SITE, modelKey: "filled-singleton", expectedCandidateRevision: 1 });
            await engine.setModelAccess({ scope: SITE, modelKey: "filled-singleton", isPublic: true });
            const created = await engine.saveRecord({ scope: SITE, modelKey: "filled-singleton", recordKey: SINGLETON_RECORD_KEY, patch: { shared: { note: "filled once" } }, expectedDefinitionRevision: filled.definitionRevision });
            assert.equal(created.outcome, "created");
            assert.equal(created.record.visible, true);
            assert.equal((await engine.readPublic({ scope: SITE, modelKey: "filled-singleton", locale: "en-US" })).status, "ready");
            await rejects(() => engine.markRecord({ scope: SITE, modelKey: "filled-singleton", recordKey: SINGLETON_RECORD_KEY, expectedRevision: created.record.revision, visible: false }), 400, "CONTENT_RECORD_STATE_LOCKED");
            await store.updateRecord({ scope: SITE, modelKey: "filled-singleton", recordKey: SINGLETON_RECORD_KEY, expectedRevision: created.record.revision, expectedDefinitionRevision: created.model.definitionRevision, visible: false });
            assert.deepEqual(await engine.readPublic({ scope: SITE, modelKey: "filled-singleton", locale: "en-US" }), { status: "missing" });
            pass("E8f 缺省与空列表", "未公开的模型与单条在引擎层返回空（服务层收敛为同一个缺省结果）；公开但没有记录的列表是成功的空页；绕过引擎被隐藏的单条公开后仍是缺省结果；单条经引擎首次填写即 created 且可见，没有显隐操作（400 CONTENT_RECORD_STATE_LOCKED），被隐藏后回到缺省结果");
        }

        // ---- E9 唯一约束被移除 ----
        {
            const other = join(run, "broken", "managed-content.sqlite");
            await mkdir(dirname(other), { recursive: true, mode: 0o700 });
            const Database = load("better-sqlite3");
            // 全部在独立进程里做：一个进程对同一个库只打开一个实例，与 Core 运行路径一致。
            // 不在父进程里重开同一个库：同一进程里「销毁后对同一路径重开、且重开时结构推送执行过 DDL」的实例，
            // 在外部连接提交之后可能读到过期的表结构（约束检查因此假通过），这条路径不能当作证据。
            const uniqueIndexes = () => {
                const reader = new Database(other, { readonly: true });
                const names = reader.prepare("pragma index_list('managed_records')").all().filter((index) => index.unique === 1).map((index) => index.name);
                reader.close();
                return names;
            };
            const dropAll = () => {
                const writer = new Database(other);
                for (const name of uniqueIndexes()) writer.exec(`drop index if exists ${JSON.stringify(name)}`);
                writer.close();
            };
            const guardWorker = async (index) => {
                const worker = await Worker.start(index, { ...env, MOSAIC_CONTENT_DB: other });
                workers.push(worker);
                return worker;
            };
            const first = await guardWorker(20);
            const droppable = uniqueIndexes();
            assert.ok(droppable.length > 0, "expected a unique index on managed_records");
            dropAll();
            assert.deepEqual(uniqueIndexes(), []);
            await assert.rejects(first.call("guard"), /missing its unique constraint on managed_records/);
            // 约束确实没了：绕过引擎的重复记录键可以落库
            const stamp = now();
            const insert = "insert into managed_records (model_id, record_key, revision, visible, archived, content, created_at, updated_at) values (?, ?, 1, 0, 0, '{}', ?, ?)";
            for (let attempt = 0; attempt < 2; attempt += 1) await first.call("raw.run", { sql: insert, params: ["site:site:broken", "duplicate", stamp, stamp] });
            const duplicates = await first.call("raw.get", { sql: "select count(*) as total from managed_records where record_key = 'duplicate'" });
            assert.equal(Number(duplicates.total), 2);
            await first.call("raw.run", { sql: "delete from managed_records where record_key = 'duplicate'" });
            first.child.kill("SIGKILL");
            await once(first.child, "exit");
            // 换新进程重新打开：开发态的结构推送把索引补了回来，这一次检查通过
            const second = await guardWorker(21);
            assert.deepEqual(uniqueIndexes(), droppable);
            await second.call("guard");
            second.child.kill("SIGKILL");
            await once(second.child, "exit");
            pass(
                "E9 唯一约束被移除时能被发现",
                `${droppable.join(", ")}；打开期间被外部删除后，约束检查报出 missing its unique constraint on managed_records，重复的记录键可以落库（2 行）；换新进程重新打开时开发态结构推送补回了索引，检查通过`,
            );
        }
    } finally {
        for (const worker of workers) {
            if (worker.child.exitCode === null && worker.child.signalCode === null) worker.child.kill("SIGKILL");
        }
        await store?.close?.().catch(() => undefined);
    }
}

let run;
try {
    run = realpathSync(await mkdtemp(join(tmpdir(), "mosaic-managed-content-engine-")));
    console.log(`实验目录：${run}`);
    await main(run);
} catch (error) {
    console.error(`\nFAIL ${error?.message ?? error}`);
    // 栈只留脚本与引擎的调用链，跳过 drizzle 与 Node 的内部帧
    for (const line of String(error?.stack ?? "").split("\n").slice(1)) if (/managed-content|experiment\.mjs/.test(line)) console.error(line);
    const chain = [];
    for (let cause = error?.cause; cause; cause = cause.cause) chain.push(`${cause.code ?? cause.name ?? "Error"}: ${cause.message}`);
    if (chain.length > 0) console.error(`原因链：${chain.join(" ← ")}`);
    if (error instanceof ManagedContentError) console.error(`失败码：${error.status} ${error.failureCode} ${JSON.stringify({ fields: error.fields, details: error.details })}`);
    console.error(`\n诊断目录保留在 ${run}`);
    process.exit(1);
}
await rm(run, { recursive: true, force: true });
console.log(`\n全部 ${passed} 项通过，实验目录已清理。`);
