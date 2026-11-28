// Test fixture. Loaded only by the disposable PostgreSQL experiment, never by installed Core.
const { createHash, randomUUID } = require("node:crypto");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");

const ARTICLES = "lab-articles";
const CATEGORIES = "lab-categories";
const STATES = "lab-publications";
const RECEIPTS = "lab-receipts";
const MIGRATION = "20261125_000000_postgres_lab";
const CHECKPOINT = "20261125_000001_postgres_lab_checkpoint";
const POOL_MAX = 3;

function describeError(error) {
    return {
        message: error.message,
        code: error.code ?? error.cause?.code ?? error.cause?.cause?.code,
    };
}

async function config({ connectionString, actor, pg, migrations, migrationDir }) {
    const { buildConfig } = await import("payload");
    const { postgresAdapter } = await import("@payloadcms/db-postgres");
    return buildConfig({
        secret: randomUUID(),
        admin: { disable: true },
        typescript: { autoGenerate: false },
        telemetry: false,
        localization: { locales: ["en-US", "zh-CN"], defaultLocale: "en-US", fallback: false },
        db: postgresAdapter({
            pg,
            pool: { connectionString, application_name: actor, max: POOL_MAX, connectionTimeoutMillis: 3000, statement_timeout: 10000, idle_in_transaction_session_timeout: 15000 },
            push: false,
            disableCreateDatabase: true,
            migrationDir,
            prodMigrations: migrations,
        }),
        collections: [
            { slug: CATEGORIES, fields: [{ name: "name", type: "text", required: true }] },
            { slug: ARTICLES, versions: { drafts: true, maxPerDoc: 100 }, fields: [
                { name: "title", type: "text", required: true, localized: true },
                { name: "category", type: "relationship", relationTo: CATEGORIES, hasMany: true },
                { name: "publicationKey", type: "text", index: true },
            ] },
            { slug: STATES, fields: [
                { name: "revision", type: "number", required: true },
                { name: "publishedVersion", type: "number" },
            ] },
            { slug: RECEIPTS, fields: [
                { name: "commandKey", type: "text", required: true, unique: true },
                { name: "fingerprint", type: "text", required: true },
                { name: "revision", type: "number", required: true },
                { name: "version", type: "number", required: true },
                // Test-only switch for a genuine PostgreSQL deferred constraint failure.
                { name: "failAtCommit", type: "checkbox", defaultValue: false },
            ] },
        ],
    });
}

// Only observe driver failures and inject faults into the isolated test pool.
function instrumentPool(pg) {
    const trace = [];
    const checkout = new Map();
    let fault;
    class LabPool extends pg.Pool {
        constructor(options) {
            super(options);
            this.on("acquire", client => checkout.set(client.processID, client));
            this.on("release", (error, client) => {
                checkout.delete(client.processID);
                if (error) trace.push({ phase: "discard", pid: client.processID });
            });
            this.on("remove", client => checkout.delete(client.processID));
            // A disconnected idle pg client emits a pool error as well. Record it so this
            // diagnostic process can continue and independently inspect rollback outcomes.
            this.on("error", (error, client) => trace.push({ phase: "pool", pid: client?.processID, error: error.code ?? error.message }));
            this.on("connect", client => {
                const original = client.query.bind(client);
                client.query = (query, ...other) => {
                    const statement = (typeof query === "string" ? query : query.text).trim().toLowerCase();
                    const phase = /^(begin|commit|rollback)(?:\s|$)/.exec(statement)?.[1];
                    if (!phase || typeof other.at(-1) === "function") return original(query, ...other);
                    if (fault === "begin" && phase === "begin") {
                        fault = undefined;
                        query = "begin invalid_pilot_transaction_mode";
                    }
                    if (fault === "rollback" && phase === "rollback") {
                        fault = undefined;
                        // End the real backend before it can execute ROLLBACK.
                        query = "select pg_terminate_backend(pg_backend_pid())";
                    }
                    const dropAck = fault === "commit-ack" && phase === "commit";
                    if (dropAck) fault = undefined;
                    return original(query, ...other).then(result => {
                        trace.push({ phase, pid: client.processID, result: result.command });
                        if (dropAck) throw Object.assign(new Error("injected lost COMMIT acknowledgement"), { code: "PILOT_COMMIT_ACK_LOST" });
                        return result;
                    }).catch(error => {
                        trace.push({ phase, pid: client.processID, error: error.code ?? error.message });
                        throw error;
                    });
                };
            });
        }
    }
    return { pg: { ...pg, Pool: LabPool }, trace, checkout, arm: point => { fault = point; } };
}

async function open() {
    const { getPayload, createLocalReq } = await import("payload");
    const { sql } = await import("@payloadcms/db-postgres");
    const pg = (await import("pg")).default;
    const io = instrumentPool(pg);
    const pauseMigration = process.env.MOSAIC_PG_LAB_INTERRUPT === "1";
    const migrationFile = await readFile(join(__dirname, "payload-postgres-lab.sql"), "utf8");
    const migrations = [
        { name: MIGRATION, up: ({ db }) => db.execute(sql.raw(migrationFile)) },
        { name: CHECKPOINT, up: async ({ db }) => {
            await db.execute(sql`create table lab_migration_checkpoint (id integer primary key)`);
            if (pauseMigration) {
                process.send({ type: "migration-paused" });
                await new Promise(() => {});
            }
        } },
    ];
    const payload = await getPayload({
        config: config({ pg: io.pg, connectionString: process.env.MOSAIC_PG_LAB_URL, actor: process.env.MOSAIC_PG_LAB_ACTOR, migrations, migrationDir: __dirname }),
        key: "mosaic-postgres-lab",
    });
    const db = payload.db;
    const baseline = {
        locale: "en-US", depth: 0, overrideAccess: true,
    };
    async function readiness() {
        // Verify real DB access and the fixture schema, not just Nest's HTTP liveness.
        const result = await db.pool.query("select current_setting('server_version') as version, to_regclass('lab_migration_checkpoint') as checkpoint");
        if (!result.rows[0]?.checkpoint) throw new Error("Payload lab migrations incomplete");
        return { ...result.rows[0], node: process.version, mode: process.env.NODE_ENV, adapter: db.name };
    }
    await readiness();

    const storedReceipt = async (commandKey, req) => (await payload.find({
        collection: RECEIPTS, where: { commandKey: { equals: commandKey } }, limit: 1, depth: 0, req,
    })).docs[0];
    const receiptView = ({ commandKey, revision, version }) => ({ commandKey, revision, version });

    async function publish(input) {
        const { commandKey, expected, stateId, articleId, title, category, fault } = input;
        const fingerprint = createHash("sha256").update(JSON.stringify([expected, stateId, articleId, title, category])).digest("hex");
        const checked = doc => {
            if (doc.fingerprint !== fingerprint) throw Object.assign(new Error("Command identity already used for different input"), { code: "PILOT_IDENTITY_CONFLICT" });
            return receiptView(doc);
        };
        const req = await createLocalReq({ locale: "en-US", fallbackLocale: false }, payload);
        if (fault === "begin" || fault === "rollback" || fault === "commit-ack") io.arm(fault);
        const transactionID = await db.beginTransaction();
        if (transactionID == null) throw new Error("Postgres adapter did not start a transaction");
        req.transactionID = transactionID;
        let ending = false;
        try {
            const replay = await storedReceipt(commandKey, req);
            if (replay) {
                const view = checked(replay);
                ending = true;
                await db.rollbackTransaction(transactionID);
                return { status: "replayed", receipt: view };
            }
            // Both predicates are main-table scalars; no `id` option (which bypasses where).
            const guarded = await db.updateOne({ collection: STATES, options: { atomic: true }, req,
                where: { and: [{ id: { equals: stateId } }, { revision: { equals: expected } }] },
                data: { revision: expected + 1 },
            });
            if (!guarded) {
                // Under READ COMMITTED this also covers simultaneous retries of the winning key.
                const winner = await storedReceipt(commandKey, req);
                const view = winner ? checked(winner) : null;
                ending = true;
                await db.rollbackTransaction(transactionID);
                return view ? { status: "replayed", receipt: view } : { status: "conflict" };
            }
            await payload.update({ ...baseline, collection: ARTICLES, id: articleId, req, draft: false,
                data: { title, category: [category], publicationKey: commandKey, _status: "published" },
            });
            const version = (await payload.findVersions({ collection: ARTICLES, req, depth: 0, limit: 2,
                where: { and: [{ parent: { equals: articleId } }, { "version.publicationKey": { equals: commandKey } }] },
            })).docs;
            if (version.length !== 1) throw new Error("Expected one native Payload version from the same transaction");
            await payload.update({ collection: STATES, id: stateId, req, data: { publishedVersion: version[0].id } });
            const receipt = await payload.create({ collection: RECEIPTS, req, data: {
                commandKey, fingerprint, revision: expected + 1, version: version[0].id, failAtCommit: fault === "commit-rejected",
            } });
            if (fault === "after-write" || fault === "rollback") throw Object.assign(new Error("injected before COMMIT"), { code: "PILOT_BEFORE_COMMIT" });

            ending = true;
            let adapterError;
            try { await db.commitTransaction(transactionID); } catch (error) { adapterError = describeError(error); }
            // Use a new request (no transactionID), with no replicas. This is the consumer-facing
            // recovery protocol, and records the adapter result separately from actual durability.
            const committed = await storedReceipt(commandKey);
            if (!committed) return { status: "commit-unconfirmed", adapterError };
            if (committed.id !== receipt.id) throw new Error("Receipt identity drifted");
            return { status: "committed", receipt: checked(committed), adapterError };
        } catch (error) {
            if (ending) throw error;
            let adapterError;
            try { await db.rollbackTransaction(transactionID); } catch (rollbackError) { adapterError = describeError(rollbackError); }
            return { status: "rolled-back", code: error.code ?? "UNEXPECTED", reason: error.message, adapterError };
        }
    }
    return {
        async handle(operation, input) {
            switch (operation) {
                case "ready": return readiness();
                case "seed": {
                    const a = await payload.create({ collection: CATEGORIES, data: { name: "Before" } });
                    const b = await payload.create({ collection: CATEGORIES, data: { name: "After" } });
                    const article = await payload.create({ ...baseline, collection: ARTICLES, data: { title: "Original", category: [a.id], _status: "published" } });
                    const state = await payload.create({ collection: STATES, data: { revision: 0 } });
                    return { articleId: article.id, stateId: state.id, category: b.id };
                }
                case "publish": return publish(input);
                case "view": {
                    const article = await payload.findByID({ ...baseline, collection: ARTICLES, id: input.articleId });
                    const state = await payload.findByID({ collection: STATES, id: input.stateId });
                    const versions = await payload.findVersions({ collection: ARTICLES, depth: 0, limit: 0, where: { parent: { equals: input.articleId } } });
                    const receipts = await payload.find({ collection: RECEIPTS, limit: 0, sort: "revision" });
                    return { title: article.title, category: article.category, revision: state.revision, publishedVersion: state.publishedVersion,
                        versions: versions.docs.map(row => ({ id: row.id, key: row.version.publicationKey, title: row.version.title, category: row.version.category })).sort((a, b) => a.id - b.id),
                        receipts: receipts.docs.map(receiptView) };
                }
                case "diagnostics": return { pool: { total: db.pool.totalCount, idle: db.pool.idleCount, waiting: db.pool.waitingCount },
                    checkout: [...io.checkout.keys()], sessions: Object.keys(db.sessions).length, trace: io.trace.splice(0) };
                case "clean-fault-fixture": {
                    // Only after measuring a leaked checkout. Prevent the disposable test process from hanging.
                    for (const client of io.checkout.values()) client.release(new Error("discarding failed-BEGIN test connection"));
                    return null;
                }
                default: throw new Error("Unknown test operation");
            }
        },
        async close() {
            await payload.destroy();
            await db.pool.end();
        },
    };
}

module.exports = { config, open, describeError, MIGRATION, CHECKPOINT, POOL_MAX };
