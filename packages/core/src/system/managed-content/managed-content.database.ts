import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { createRequire } from "node:module";
import { isAbsolute } from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { ContentSiteStore } from "../site/site-content.store";
import { ManagedContentStore, prepareManagedContentDirectory } from "./managed-content.store";

function postgresManagedStore(content: ContentEngine, current: () => ContentTransaction | undefined): ManagedContentStore {
    return new ManagedContentStore({
        sql: createRequire(__filename)("@payloadcms/db-postgres").sql,
        drizzle: { execute: query => {
            const req = current();
            return req ? content.executeTransaction(req, query) : content.localApi().db.drizzle.execute(query);
        } },
    });
}

/** 正式模式复用内容引擎。隔离试点继续使用独立 SQLite 文件。 */
@Injectable()
export class ManagedContentDatabase implements OnModuleInit, OnModuleDestroy {
    private readonly directory = process.env.MOSAIC_PAYLOAD_SQLITE_PILOT_DIR;
    private instance?: ManagedContentStore;
    private readonly transactions = new AsyncLocalStorage<ContentTransaction>();
    private readonly site: ContentSiteStore;

    constructor(private readonly content: ContentEngine) { this.site = new ContentSiteStore(content); }

    get usesPostgres(): boolean { return this.content.supportsTransactions; }

    get store(): ManagedContentStore | null {
        if (this.usesPostgres && !this.instance) {
            this.instance = postgresManagedStore(this.content, () => this.transaction);
        }
        return this.instance ?? null;
    }

    get transaction(): ContentTransaction | undefined { return this.transactions.getStore(); }

    async transactionLanguages() {
        const req = this.transaction;
        return req ? this.site.languages(req) : null;
    }

    async mutate<T>(work: () => Promise<T>): Promise<T> {
        if (!this.usesPostgres) return work();
        return this.content.transaction(async req => {
            await this.site.lock(req);
            return this.transactions.run(req, work);
        });
    }

    async snapshot<T>(work: () => Promise<T>): Promise<T> {
        if (!this.usesPostgres || this.transaction) return work();
        return this.content.transaction(req => this.transactions.run(req, work), true);
    }

    async onModuleInit(): Promise<void> {
        if (!this.directory) return;
        if (process.env.NODE_ENV !== "development" || process.env.APP_LISTEN_HOST !== "127.0.0.1" || !isAbsolute(this.directory)) {
            throw new Error("Managed content pilot requires development mode, a 127.0.0.1 bind and an absolute pilot directory");
        }
        if (process.env.DATABASE_PROVIDER !== "sqlite" || !process.env.SQLITE_DATABASE_PATH) {
            throw new Error("Managed content pilot requires an explicitly configured SQLite platform database");
        }
        const store = new ManagedContentStore({
            database: await prepareManagedContentDirectory(this.directory, process.env.SQLITE_DATABASE_PATH),
            load: createRequire(__filename),
        });
        await store.open();
        this.instance = store;
    }

    async onModuleDestroy(): Promise<void> {
        await this.instance?.close();
        this.instance = undefined;
    }
}
