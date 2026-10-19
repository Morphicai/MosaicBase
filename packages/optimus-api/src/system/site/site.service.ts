import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { defaultSiteConfig, parseSiteConfig, resolveSiteConfig, SiteConfig, ResolvedSiteConfig } from "@mosaic-base/site-contract";
import { SiteEntity } from "./site.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
import { configurationDigest, issueConfigurationConfirmation, verifyConfigurationConfirmation } from "../../shared/utils/configuration-confirmation";

export interface ManagedSiteConfig { config: SiteConfig; revision: number; }
export interface SiteLanguageImpact {
    disabledLanguages: string[];
    defaultLanguage: { before: string; after: string };
    affectedLanguages: { language: string; publishedArticles: number; pathPrefix: string }[];
    removedCopyLanguages: string[];
    affectedArticles: number;
    requiresConfirmation: boolean;
}
interface SiteWriteInput { config: SiteConfig; expectedRevision: number; confirmation?: string; }

@Injectable()
export class SiteService {
    constructor(
        @InjectRepository(SiteEntity) private readonly sites: Repository<SiteEntity>,
        private readonly catalog: FileCatalog,
        private readonly storageTransactions: StorageTransactions,
    ) {}
    private project(stored?: SiteEntity): ManagedSiteConfig {
        return { config: parseSiteConfig(stored?.config || defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086")), revision: stored?.rowRevision ?? 0 };
    }
    async getManaged(): Promise<ManagedSiteConfig> { return this.project(await this.sites.findOne({ key: "main" })); }
    /** Business/public readers consume the config, never its management envelope. */
    async get(): Promise<SiteConfig> { return (await this.getManaged()).config; }
    async getResolved(language?: string): Promise<ResolvedSiteConfig> { return resolveSiteConfig(await this.get(), language); }
    async enabledLanguages(): Promise<string[]> { return (await this.get()).enabledLanguages; }

    private input(value: unknown, preview = false): SiteWriteInput {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("SITE_INPUT_INVALID");
        const data = value as Record<string, unknown>;
        if (Object.keys(data).some(key => !["config", "expectedRevision", ...(preview ? [] : ["confirmation"])].includes(key))) throw new BadRequestException("SITE_INPUT_INVALID");
        if (!Number.isSafeInteger(data.expectedRevision) || Number(data.expectedRevision) < 0 || Number(data.expectedRevision) >= 2147483647) throw new BadRequestException("SITE_REVISION_REQUIRED");
        if (data.confirmation !== undefined && (typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048)) throw new BadRequestException("SITE_CONFIRMATION_INVALID");
        let config: SiteConfig;
        try { config = parseSiteConfig(data.config); } catch { throw new BadRequestException("SITE_CONFIG_INVALID"); }
        return { config, expectedRevision: Number(data.expectedRevision), ...(data.confirmation === undefined ? {} : { confirmation: data.confirmation as string }) };
    }
    private async current(manager: EntityManager, revision: number): Promise<ManagedSiteConfig> {
        const state = this.project(await manager.getRepository(SiteEntity).findOne("main"));
        if (state.revision !== revision) throw new ConflictException("SITE_REVISION_CONFLICT");
        return state;
    }
    private async languageImpact(manager: EntityManager, current: SiteConfig, candidate: SiteConfig): Promise<SiteLanguageImpact> {
        const disabledLanguages = current.enabledLanguages.filter(language => !candidate.enabledLanguages.includes(language)).sort();
        let affectedLanguages: SiteLanguageImpact["affectedLanguages"] = [];
        if (disabledLanguages.length) {
            // One bounded aggregate query, not one query for every configured locale.
            const counts = await manager.getRepository(ArticleEntity).createQueryBuilder("article").select("article.language", "language").addSelect("COUNT(*)", "count")
                .where("article.status = :status", { status: "published" }).andWhere("article.isDeleted = :deleted", { deleted: false }).andWhere("article.publishedVersionId IS NOT NULL").groupBy("article.language").getRawMany();
            const disabled = new Set(disabledLanguages);
            affectedLanguages = counts.filter(row => disabled.has(row.language)).map(row => ({ language: row.language, publishedArticles: Number(row.count), pathPrefix: `/${row.language}/` })).sort((a, b) => a.language < b.language ? -1 : a.language > b.language ? 1 : 0);
        }
        const affectedArticles = affectedLanguages.reduce((sum, language) => sum + language.publishedArticles, 0);
        const removedCopyLanguages = disabledLanguages.filter(language => !!current.copy[language]);
        return { disabledLanguages, defaultLanguage: { before: current.defaultLanguage, after: candidate.defaultLanguage }, affectedLanguages, removedCopyLanguages, affectedArticles, requiresConfirmation: affectedArticles > 0 || removedCopyLanguages.length > 0 };
    }
    async previewLanguageImpact(value: unknown, userId: string) {
        const input = this.input(value, true);
        return this.storageTransactions.run(async manager => {
            const current = await this.current(manager, input.expectedRevision);
            if (current.revision >= 2147483646) throw new ServiceUnavailableException("SITE_REVISION_EXHAUSTED");
            await this.catalog.validatePublicReferences([input.config.logoUrl, input.config.seo.imageUrl], manager);
            const impact = await this.languageImpact(manager, current.config, input.config), inputDigest = configurationDigest(input.config), impactDigest = configurationDigest(impact);
            const confirmation = issueConfigurationConfirmation({ aud: "site-language-impact", actorId: String(userId), revision: current.revision, inputDigest, effectDigest: impactDigest });
            return { expectedRevision: current.revision, inputDigest, impactDigest, impact, confirmation };
        });
    }
    async update(value: unknown, userId: string): Promise<ManagedSiteConfig> {
        const input = this.input(value);
        return this.storageTransactions.run(async manager => {
            const current = await this.current(manager, input.expectedRevision);
            if (current.revision >= 2147483646) throw new ServiceUnavailableException("SITE_REVISION_EXHAUSTED");
            await this.catalog.validatePublicReferences([input.config.logoUrl, input.config.seo.imageUrl], manager);
            const impact = await this.languageImpact(manager, current.config, input.config);
            if (impact.requiresConfirmation && !input.confirmation) throw new ConflictException("SITE_LANGUAGE_CONFIRMATION_REQUIRED");
            if (input.confirmation) {
                const proof = verifyConfigurationConfirmation(input.confirmation, "site-language-impact", String(userId));
                if (proof.revision !== current.revision || proof.inputDigest !== configurationDigest(input.config) || proof.effectDigest !== configurationDigest(impact)) throw new ConflictException("SITE_LANGUAGE_IMPACT_CHANGED");
            }
            const next = current.revision + 1, repo = manager.getRepository(SiteEntity);
            if (!current.revision) await repo.insert({ key: "main", config: input.config, rowRevision: next, updatedBy: String(userId) });
            else {
                const result = await repo.update({ key: "main", rowRevision: current.revision }, { config: input.config, rowRevision: next, updatedBy: String(userId) });
                if (result.affected !== 1) throw new ConflictException("SITE_REVISION_CONFLICT");
            }
            return { config: input.config, revision: next };
        }).catch(error => {
            const code = error?.driverError?.code || error?.code;
            if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code)) throw new ConflictException("SITE_REVISION_CONFLICT");
            throw error;
        });
    }
}
