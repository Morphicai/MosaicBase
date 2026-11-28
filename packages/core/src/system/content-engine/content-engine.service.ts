import { Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { randomBytes } from "node:crypto";
import { mkdir, stat } from "node:fs/promises";
import { createRequire } from "node:module";
import { isAbsolute, join } from "node:path";
import { pathToFileURL } from "node:url";
import { nativeContentCollections } from "./native-content-models";
import { contentMigrations } from "./migrations";

interface ContentPostgresClient {
    query<T>(statement: string, values?: readonly unknown[]): Promise<{ rows: T[] }>;
}

interface ContentPool extends ContentPostgresClient {
    connect(): Promise<ContentPostgresClient & { release(error?: Error): void }>;
    on(event: "error", listener: () => void): void;
    end(): Promise<void>;
}

export type ContentTransaction = { transactionID: number | string };

interface ContentTransactionSession {
    db: ContentLocalApi["db"]["drizzle"] & { session: { client: ContentPostgresClient } };
}

const MIGRATION_LOCK = 783990023;
const postgresRelations = [
    "mosaic_home_copy", "mosaic_forms", "mosaic_translations", "mosaic_translation_namespaces",
    "mosaic_site_presentation", "mosaic_site_policy", "mosaic_categories", "mosaic_articles",
    "_mosaic_articles_v", "mosaic_article_state", "mosaic_article_receipts", "mosaic_article_operations",
    "managed_models", "managed_records", "managed_grants",
    "mosaic_promotions", "mosaic_promotion_versions", "mosaic_promotion_commands", "mosaic_home_promotion",
    "mosaic_metadata", "mosaic_metadata_versions", "mosaic_metadata_dependencies", "mosaic_metadata_commands", "mosaic_metadata_previews",
    "mosaic_content_reference_consumers", "mosaic_content_reference_projections",
    "op_sys_oss", "op_storage_policy", "op_content_media_reference", "payload_migrations",
];

// Keep Payload's ESM and newer TypeScript declarations on the Core side of this boundary.
interface ContentLocalApi {
    init(options: object): Promise<void>;
    db: {
        drizzle: { execute(query: unknown): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> };
        connect(): Promise<void>;
        migrate(options: object): Promise<void>;
        updateOne<T>(args: object): Promise<T | null>;
        deleteVersions(args: object): Promise<void>;
        beginTransaction(options?: { isolationLevel: "repeatable read" }): Promise<ContentTransaction["transactionID"] | null>;
        commitTransaction(id: ContentTransaction["transactionID"]): Promise<void>;
        rollbackTransaction(id: ContentTransaction["transactionID"]): Promise<void>;
        pool?: ContentPool;
        sessions?: Record<string, ContentTransactionSession>;
    };
    find<T>(args: object): Promise<{ docs: T[]; totalDocs: number }>;
    findVersions<T>(args: object): Promise<{ docs: T[]; totalDocs: number }>;
    create<T>(args: object): Promise<T>;
    update<T>(args: object): Promise<T>;
    delete(args: object): Promise<unknown>;
    destroy(): Promise<void>;
}

@Injectable()
export class ContentEngine implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(ContentEngine.name);
    private api?: ContentLocalApi;

    get enabled(): boolean {
        return Boolean(process.env.MOSAIC_CONTENT_POSTGRES_URL || process.env.MOSAIC_PAYLOAD_SQLITE_PILOT_DIR);
    }

    get supportsTransactions(): boolean {
        return Boolean(process.env.MOSAIC_CONTENT_POSTGRES_URL);
    }

    localApi(): ContentLocalApi {
        if (!this.api) throw new NotFoundException("CONTENT_ENGINE_DISABLED");
        return this.api;
    }

    /** Execute a static parameterized statement on the same connection as Payload writes. */
    async queryTransaction<T = Record<string, unknown>>(req: ContentTransaction, statement: string, values: readonly unknown[] = []): Promise<T[]> {
        const client = this.localApi().db.sessions?.[String(req.transactionID)]?.db.session.client;
        if (!this.supportsTransactions || !client) throw new Error("A live PostgreSQL content transaction is required");
        return (await client.query<T>(statement, values)).rows;
    }

    executeTransaction(req: ContentTransaction, query: unknown) {
        const db = this.localApi().db.sessions?.[String(req.transactionID)]?.db;
        if (!this.supportsTransactions || !db) throw new Error("A live PostgreSQL content transaction is required");
        return db.execute(query);
    }

    async transaction<T>(work: (req: ContentTransaction) => Promise<T>, repeatableRead = false): Promise<T> {
        const { db } = this.localApi();
        const transactionID = await db.beginTransaction(repeatableRead ? { isolationLevel: "repeatable read" } : undefined);
        if (transactionID == null) throw new Error("The content adapter did not start a transaction");
        let result: T;
        try {
            result = await work({ transactionID });
        } catch (error) {
            try {
                await db.rollbackTransaction(transactionID);
            } catch (rollbackError) {
                this.logger.error("The content transaction rollback failed");
                throw new AggregateError([error, rollbackError], "Content transaction rollback failed");
            }
            throw error;
        }
        if (!db.sessions?.[String(transactionID)]) throw new Error("The content transaction already ended");
        await db.commitTransaction(transactionID);
        return result;
    }

    async onModuleInit(): Promise<void> {
        if (!this.enabled) return;
        const { MOSAIC_CONTENT_POSTGRES_URL: postgres, MOSAIC_PAYLOAD_SQLITE_PILOT_DIR: sqlite } = process.env;
        if (postgres && sqlite) throw new Error("Select one Mosaic content database");
        if (process.env.PAYLOAD_DROP_DATABASE === "true") throw new Error("Mosaic content databases use versioned migrations");

        const load = createRequire(__filename);
        const { buildConfig, BasePayload } = load("payload");
        const api: ContentLocalApi = new BasePayload();
        try {
            const adapter = postgres ? this.postgresAdapter(load, postgres) : await this.sqliteAdapter(load, sqlite);
            await api.init({
                disableDBConnect: Boolean(postgres),
                config: buildConfig({
                    secret: adapter.secret,
                    telemetry: false,
                    admin: { disable: true },
                    typescript: { autoGenerate: false },
                    db: adapter.db,
                    collections: nativeContentCollections(Boolean(postgres)),
                }),
            });
            if (postgres) {
                await api.db.connect();
                const pool = api.db.pool;
                pool.on("error", () => this.logger.warn("The PostgreSQL content pool discarded an idle connection"));
                const { rows } = await pool.query<{ database: string }>("select current_database() as database");
                if (rows[0].database === (process.env.POSTGRES_DATABASE || "mosaic")) {
                    throw new Error("PostgreSQL content and platform databases must be distinct");
                }
                await this.migratePostgres(api, pool, contentMigrations(load("@payloadcms/db-postgres").sql));
                await this.assertPostgresStructure(pool);
            }
            this.api = api;
        } catch (error) {
            await this.close(api).catch(() => this.logger.warn("Content database cleanup failed"));
            throw error;
        }
    }

    private async migratePostgres(api: ContentLocalApi, pool: ContentPool, migrations: ReturnType<typeof contentMigrations>): Promise<void> {
        const lock = await pool.connect();
        try {
            await lock.query("SELECT pg_advisory_lock($1::bigint)", [MIGRATION_LOCK]);
            await api.db.migrate({ migrations });
            const { rows } = await lock.query<{ name: string }>("SELECT name FROM payload_migrations");
            const installed = new Set(rows.map(({ name }) => name));
            if (installed.size !== migrations.length || migrations.some(({ name }) => !installed.has(name))) {
                throw new Error("CONTENT_SCHEMA_VERSION_MISMATCH");
            }
            await lock.query("SELECT pg_advisory_unlock($1::bigint)", [MIGRATION_LOCK]);
            lock.release();
        } catch (error) {
            // Drop the connection on failure so a held session lock is released.
            lock.release(error instanceof Error ? error : new Error("Content migration failed"));
            throw error;
        }
    }

    private async assertPostgresStructure(pool: ContentPool): Promise<void> {
        const { rows } = await pool.query<{ name: string }>(
            "SELECT name FROM unnest($1::text[]) AS candidate(name) WHERE to_regclass(format('public.%I', name)) IS NULL",
            [postgresRelations],
        );
        if (rows.length) throw new Error("CONTENT_SCHEMA_RELATION_MISSING");
    }

    async checkReady(): Promise<void> {
        if (this.supportsTransactions) await this.assertPostgresStructure(this.localApi().db.pool);
    }

    private postgresAdapter(load: NodeRequire, connectionString: string) {
        const secret = process.env.MOSAIC_CONTENT_SECRET;
        if (process.env.DATABASE_PROVIDER !== "postgresql" || !secret || secret.length < 32) {
            throw new Error("PostgreSQL content requires the PostgreSQL platform provider and MOSAIC_CONTENT_SECRET");
        }
        const { postgresAdapter } = load("@payloadcms/db-postgres");
        return { secret, db: postgresAdapter({
            pool: { connectionString, max: 5, connectionTimeoutMillis: 3000, statement_timeout: 10000 },
            disableCreateDatabase: true,
            push: false,
        }) };
    }

    private async sqliteAdapter(load: NodeRequire, directory: string) {
        if (process.env.NODE_ENV !== "development" || process.env.APP_LISTEN_HOST !== "127.0.0.1" || !isAbsolute(directory)) {
            throw new Error("Payload SQLite pilot requires a development loopback bind and an absolute directory");
        }
        if (process.env.DATABASE_PROVIDER !== "sqlite" || !process.env.SQLITE_DATABASE_PATH) {
            throw new Error("Payload SQLite pilot requires an explicitly configured SQLite platform database");
        }
        await mkdir(directory, { recursive: true, mode: 0o700 });
        const database = join(directory, "payload.sqlite");
        const platform = await stat(process.env.SQLITE_DATABASE_PATH);
        const content = await stat(database).catch(error => {
            if (error.code === "ENOENT") return undefined;
            throw error;
        });
        if (content && content.dev === platform.dev && content.ino === platform.ino) {
            throw new Error("Payload and platform must use different SQLite files");
        }
        const { sqliteAdapter } = load("@payloadcms/db-sqlite");
        return { secret: randomBytes(32).toString("hex"), db: sqliteAdapter({ client: { url: pathToFileURL(database).href }, push: true }) };
    }

    private async close(api: ContentLocalApi): Promise<void> {
        const pool = api.db?.pool;
        try {
            await api.destroy();
        } finally {
            await pool?.end();
        }
    }

    async onModuleDestroy(): Promise<void> {
        const api = this.api;
        this.api = undefined;
        if (api) await this.close(api);
    }
}
