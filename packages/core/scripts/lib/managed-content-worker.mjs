import { createRequire } from "node:module";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

/**
 * Managed-content worker: a child process with its own connection to the content database.
 *
 * Statements on one connection run one after another, so the only way to observe real
 * concurrent writes is several processes. The parent script starts one worker per connection
 * and talks to it over IPC:
 *   parent → worker  { id, op, args }        runs one operation and answers { id, ok, result | error }
 *                    { id, op: "arm", args } stores an operation for a race
 *                    { op: "go" }            releases every armed worker at once
 *   worker → parent  { type: "ready" | "race" | "intent" | "ack", ... }
 *
 * It requires the compiled modules from `buildPilotCore`; the store and the engine here are the
 * same code the Core service loads at runtime.
 */

const app = process.env.MOSAIC_PILOT_APP;
const database = process.env.MOSAIC_CONTENT_DB;
const index = Number(process.env.MOSAIC_PILOT_WORKER ?? "0");
if (!app || !database || !process.send) {
    throw new Error("managed-content-worker.mjs is started by a pilot script with MOSAIC_PILOT_APP, MOSAIC_CONTENT_DB and an IPC channel");
}

const load = createRequire(join(app, "package.json"));
const dist = join(app, "dist", "src", "system", "managed-content");
const { ManagedContentStore } = load(join(dist, "managed-content.store.js"));
const { ManagedContentEngine } = load(join(dist, "managed-content.engine.js"));
const { ManagedContentError } = load(join(dist, "managed-content.errors.js"));
const { SINGLETON_RECORD_KEY } = load(join(dist, "managed-content.types.js"));

const languages = async () => JSON.parse(process.env.MOSAIC_CONTENT_LANGUAGES ?? '{"defaultLanguage":"en-US","enabledLanguages":["en-US","zh-CN"]}');
const store = new ManagedContentStore({ database, load });
await store.open();
const engine = new ManagedContentEngine({ store, languages, cursorSecret: process.env.MOSAIC_CONTENT_CURSOR_SECRET ?? "managed-content-experiment" });

/** Raw SQL with positional parameters, through the same drizzle handle the store uses. */
const tagged = (text, params = []) => {
    const parts = text.split("?");
    return store.raw().sql(Object.assign(parts, { raw: parts.slice() }), ...params);
};

/** 跨进程序列化错误：业务错误带状态码；其它错误带上底层原因链（驱动通常把 SQLite 原文放在 cause 里）。 */
const describe = error => {
    if (error instanceof ManagedContentError) {
        return { status: error.status, failureCode: error.failureCode, message: error.message, ...(error.fields ? { fields: error.fields } : {}), ...(error.details ? { details: error.details } : {}) };
    }
    const chain = [];
    for (let cause = error?.cause; cause; cause = cause.cause) {
        chain.push({ message: String(cause.message ?? cause), ...(cause.code ? { code: cause.code } : {}) });
    }
    return { message: String(error?.message ?? error), ...(error?.code ? { code: error.code } : {}), ...(chain.length ? { chain } : {}) };
};

const bump = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1; };

/**
 * Read, think, write, as a real editor does. Every acknowledged save is counted per record so the
 * parent can compare "acknowledged writes" with what is actually stored.
 */
async function stress({ scope, modelKey, keys, milliseconds, think }) {
    const until = Date.now() + milliseconds;
    const created = {}, updated = {}, failures = {}, acknowledged = {};
    let attempts = 0;
    while (Date.now() < until) {
        for (const recordKey of keys) {
            attempts += 1;
            try {
                const model = await engine.lookup(scope, modelKey);
                await delay(think);
                if (!model || model.status !== "active") { bump(failures, "MODEL_NOT_ACTIVE_AT_READ"); continue; }
                const row = await store.findRecord({ scope, modelKey, recordKey, definitionRevision: model.definitionRevision, requireActive: false });
                await delay(think);
                const value = `worker-${index}-attempt-${attempts}`;
                const input = { scope, modelKey, recordKey, expectedDefinitionRevision: model.definitionRevision, patch: { shared: { note: value } } };
                if (row) input.expectedRevision = row.revision;
                const result = await engine.saveRecord(input);
                if (result.outcome === "created") bump(created, recordKey);
                else if (result.outcome === "updated") bump(updated, recordKey);
                else { bump(failures, `UNEXPECTED_OUTCOME_${result.outcome}`); continue; }
                (acknowledged[recordKey] ??= []).push(value);
            } catch (error) {
                bump(failures, error instanceof ManagedContentError ? error.failureCode : `ERROR: ${error?.message ?? error}`);
            }
        }
    }
    return { attempts, created, updated, failures, acknowledged };
}

/** Save `seq-<n>` to a singleton forever; the parent kills the process to test crash recovery. */
async function crashSequence({ scope, modelKey, field, from }) {
    for (let sequence = from; ; sequence += 1) {
        process.send({ type: "intent", index, sequence });
        const envelope = await engine.getRecord({ scope, modelKey, recordKey: SINGLETON_RECORD_KEY });
        const input = { scope, modelKey, expectedDefinitionRevision: envelope.model.definitionRevision, patch: { shared: { [field]: `seq-${sequence}` } } };
        if (envelope.record) input.expectedRevision = envelope.record.revision;
        await engine.saveRecord(input);
        process.send({ type: "ack", index, sequence });
    }
}

const operations = {
    store: ({ method, args }) => store[method](...args),
    engine: ({ method, args }) => engine[method](...args),
    "raw.run": ({ sql, params }) => store.raw().run(tagged(sql, params)),
    "raw.all": ({ sql, params }) => store.raw().all(tagged(sql, params)),
    "raw.get": ({ sql, params }) => store.raw().get(tagged(sql, params)),
    stress,
    crashSequence,
    // 打开时执行的那项唯一约束检查：实验用它证明「约束在打开期间被外部删除」能被发现
    guard: () => store.assertUniqueConstraints(),
};

const run = async ({ op, args }) => {
    if (!Object.hasOwn(operations, op)) throw new Error(`Unknown worker operation: ${op}`);
    return operations[op](args);
};

let armed = null;
process.on("message", async message => {
    try {
        if (message.op === "go") {
            armed?.();
            return;
        }
        if (message.op === "arm") {
            armed = () => run(message.args).then(
                result => process.send({ type: "race", index, ok: true, result }),
                error => process.send({ type: "race", index, ok: false, error: describe(error) }),
            );
            process.send({ id: message.id, ok: true, result: index });
            return;
        }
        process.send({ id: message.id, ok: true, result: await run(message) });
    } catch (error) {
        process.send({ id: message.id, ok: false, error: describe(error) });
    }
});

process.send({ type: "ready", index });
