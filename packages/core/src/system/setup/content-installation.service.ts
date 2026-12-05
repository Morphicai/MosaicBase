import { ConflictException, Injectable } from "@nestjs/common";
import { InjectConnection } from "@nestjs/typeorm";
import { randomUUID } from "node:crypto";
import type { Connection, QueryRunner } from "typeorm";
import { CategoryService } from "../category/category.service";
import { ContentEngine } from "../content-engine/content-engine.service";
import { SiteService } from "../site/site.service";
import { publicSiteMessageSeed } from "../../shared/database/seed-definitions";
import { PayloadI18nStore } from "../i18n/i18n-store";
import type { InitializeSystemDto } from "./dto/initialize-system.dto";

interface PairRow { installation_id: string; }

// Serializes Setup across Core processes sharing a platform database.
const SETUP_LOCK = 783990022;

@Injectable()
export class ContentInstallationService {
    constructor(
        @InjectConnection() private readonly platform: Connection,
        private readonly content: ContentEngine,
        private readonly site: SiteService,
        private readonly categories: CategoryService,
    ) {}

    get enabled() {
        // 只有平台库和内容库都是 PostgreSQL 时才启用安装配对。
        // 单镜像模式（SQLite 平台 + PG 内容）下跳过此机制。
        return this.content.supportsTransactions && this.platform.options.type === "postgres";
    }

    async lock(runner: QueryRunner): Promise<void> {
        await runner.query("SELECT pg_advisory_xact_lock($1::bigint)", [SETUP_LOCK]);
    }

    private async assertPair(pair: string | undefined, allowUnseeded: boolean): Promise<void> {
        try {
            await this.site.assertContentSitePair(pair);
        } catch (error) {
            if (allowUnseeded && error?.message === "CONTENT_SITE_NOT_INITIALIZED") return;
            throw error;
        }
    }

    async verify(installed: boolean): Promise<void> {
        if (!this.enabled) return;
        await this.content.checkReady();
        const pairs: PairRow[] = await this.platform.query("SELECT installation_id FROM op_sys_content_pair WHERE slot = 1");
        const id = pairs[0]?.installation_id;
        if (installed && !id) throw new ConflictException("CONTENT_SITE_INSTALLATION_MISMATCH");
        await this.assertPair(id, !installed);
    }

    /** Persist the identity before any cross-database write. A retry always uses this identity. */
    async claim(): Promise<string> {
        const runner = this.platform.createQueryRunner();
        try {
            await runner.startTransaction();
            await this.lock(runner);
            const pairs: PairRow[] = await runner.query("SELECT installation_id FROM op_sys_content_pair WHERE slot = 1");
            const previous = pairs[0]?.installation_id;
            await this.assertPair(previous, true);
            const id = previous ?? randomUUID();
            if (!previous) await runner.query("INSERT INTO op_sys_content_pair(slot, installation_id) VALUES (1, $1)", [id]);
            await runner.commitTransaction();
            return id;
        } catch (error) {
            if (runner.isTransactionActive) await runner.rollbackTransaction();
            throw error;
        } finally {
            await runner.release();
        }
    }

    async seed(installationId: string, dto: InitializeSystemDto): Promise<void> {
        await this.content.transaction(async req => {
            await this.site.initializeContentSite(req, { installationId, siteName: dto.siteName, siteDescription: dto.siteDescription });
            await this.categories.initializeContentCategories(req);
            const translations = new PayloadI18nStore(this.content, undefined, req);
            const namespace = publicSiteMessageSeed.rows[0].namespace;
            const existing = await translations.entries({ namespace });
            const keys = new Set(existing.list.map(row => row.key));
            const missing = publicSiteMessageSeed.rows.filter(row => !keys.has(row.key));
            if (missing.length) {
                await translations.ensureNamespace(namespace);
                const revision = (await translations.namespaceRevisions([namespace])).get(namespace) ?? 0;
                if (!await translations.setNamespaceRevision(namespace, revision, revision + 1)) {
                    throw new ConflictException("I18N_NAMESPACE_REVISION_CONFLICT");
                }
                for (const { key, translations: values } of missing) {
                    await translations.insert(namespace, key, { translations: values, remark: null });
                }
            }
        });
    }
}
