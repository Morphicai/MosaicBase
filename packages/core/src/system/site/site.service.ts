import { BadRequestException, ConflictException, Injectable, Optional, ServiceUnavailableException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { EntityManager, Repository } from "typeorm";
import { canonicalLanguageTag, defaultSiteConfig, parseSiteConfig, resolveSiteConfig, SiteConfig, ResolvedSiteConfig } from "@mosaic-base/site-contract";
import { SiteEntity } from "./site.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
import { configurationDigest, issueConfigurationConfirmation, verifyConfigurationConfirmation } from "../../shared/utils/configuration-confirmation";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { ContentSiteSeed, ContentSiteStore } from "./site-content.store";
import type { ExtensionInput, ExtensionValues } from "../content-engine/system-content-models";
import type { MetadataService } from "../metadata/metadata.service";
import type { NativeReferences } from "../content-engine/native-field-references";

export interface ManagedSiteConfig { config: SiteConfig; revision: number; presentationRevision?: number; policyRevision?: number; extensions?: ExtensionValues; metadataReferences?: NativeReferences; }
export interface SiteLanguageImpact {
    disabledLanguages: string[];
    defaultLanguage: { before: string; after: string };
    affectedLanguages: { language: string; publishedArticles: number }[];
    removedCopyLanguages: string[];
    affectedArticles: number;
    requiresConfirmation: boolean;
}
interface SiteWriteInput extends ExtensionInput {
    config: SiteConfig;
    expectedRevision?: number;
    expectedPresentationRevision?: number;
    expectedPolicyRevision?: number;
    confirmation?: string;
    metadataReferences?: unknown;
}

function siteConfigForEdit(input: unknown, references: unknown): SiteConfig {
    if (!input || typeof input !== "object" || Array.isArray(input) || !references || typeof references !== "object" || Array.isArray(references)) {
        return parseSiteConfig(input);
    }
    const config = input as SiteConfig;
    if (!config.copy || typeof config.copy !== "object" || Array.isArray(config.copy)) return parseSiteConfig(input);
    const copy = Object.fromEntries(Object.entries(config.copy).map(([tag, value]) => {
        const locale = canonicalLanguageTag(tag);
        if (!locale || !value || typeof value !== "object" || Array.isArray(value) ||
            !Object.hasOwn(references, `copy.${locale}.name`) || (value.name !== undefined && (typeof value.name !== "string" || value.name.trim()))) {
            return [tag, value];
        }
        return [tag, { ...value, name: defaultSiteConfig().copy["en-US"].name }];
    }));
    return parseSiteConfig({ ...config, copy });
}

@Injectable()
export class SiteService {
    private readonly content?: ContentSiteStore;
    private metadataLanguageCheck?: (policy: SiteConfig, req: ContentTransaction, commit: boolean) => Promise<void>;

    constructor(
        @InjectRepository(SiteEntity) private readonly sites: Repository<SiteEntity>,
        private readonly catalog: FileCatalog,
        private readonly storageTransactions: StorageTransactions,
        @Optional() engine?: ContentEngine,
    ) {
        if (engine?.supportsTransactions) this.content = new ContentSiteStore(engine);
    }
    private project(stored?: SiteEntity): ManagedSiteConfig {
        return { config: parseSiteConfig(stored?.config || defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086")), revision: stored?.rowRevision ?? 0 };
    }
    async getManaged(): Promise<ManagedSiteConfig> {
        return this.content ? this.content.getManaged() : this.project(await this.sites.findOne({ key: "main" }));
    }
    /** Business/public readers consume the config, never its management envelope. */
    async get(): Promise<SiteConfig> { return (await this.getManaged()).config; }
    async getResolved(language?: string): Promise<ResolvedSiteConfig> {
        return this.content ? this.content.getResolved(language) : resolveSiteConfig(await this.get(), language);
    }
    async publicExtensions(): Promise<ExtensionValues> { return this.content?.publicExtensions() ?? {}; }
    async enabledLanguages(): Promise<string[]> { return (await this.get()).enabledLanguages; }

    private contentStore(): ContentSiteStore {
        if (!this.content) throw new ServiceUnavailableException("CONTENT_SITE_UNAVAILABLE");
        return this.content;
    }

    async initializeContentSite(req: ContentTransaction, seed: ContentSiteSeed): Promise<void> {
        await this.contentStore().initialize(req, seed);
    }

    async assertContentSitePair(installationId?: string): Promise<void> {
        await this.contentStore().assertPair(installationId);
    }

    async lockContentPolicy(req: ContentTransaction): Promise<SiteConfig> {
        await this.contentStore().lock(req);
        return this.readContentPolicy(req);
    }

    async readContentPolicy(req: ContentTransaction): Promise<SiteConfig> {
        return (await this.contentStore().current(req)).config;
    }

    registerMetadataLanguageCheck(check: (policy: SiteConfig, req: ContentTransaction, commit: boolean) => Promise<void>) {
        this.metadataLanguageCheck = check;
    }

    registerMetadataReferences(metadata: MetadataService) { this.content?.registerMetadataReferences(metadata); }

    private async checkMetadataLanguageChange(before: SiteConfig, next: SiteConfig, req: ContentTransaction, commit: boolean) {
        if (before.defaultLanguage !== next.defaultLanguage ||
            before.enabledLanguages.length !== next.enabledLanguages.length ||
            before.enabledLanguages.some(language => !next.enabledLanguages.includes(language))) {
            await this.metadataLanguageCheck?.(next, req, commit);
        }
    }

    async recordArticlePublication(req: ContentTransaction, language: string): Promise<void> {
        await this.contentStore().notePublication(req, language);
    }

    private input(value: unknown, preview = false): SiteWriteInput {
        if (!value || typeof value !== "object" || Array.isArray(value)) throw new BadRequestException("SITE_INPUT_INVALID");
        const data = value as Record<string, unknown>;
        const baselines = this.content ? ["expectedPresentationRevision", "expectedPolicyRevision"] : ["expectedRevision"];
        if (Object.keys(data).some(key => !["config", ...baselines, ...(this.content ? ["extensions", "expectedDefinitionRevision", "metadataReferences"] : []), ...(preview ? [] : ["confirmation"])].includes(key))) throw new BadRequestException("SITE_INPUT_INVALID");
        if (baselines.some(key => !Number.isSafeInteger(data[key]) || Number(data[key]) < 0 || Number(data[key]) >= 2147483647)) throw new BadRequestException("SITE_REVISION_REQUIRED");
        if (data.confirmation !== undefined && (typeof data.confirmation !== "string" || !data.confirmation || data.confirmation.length > 2048)) throw new BadRequestException("SITE_CONFIRMATION_INVALID");
        let config: SiteConfig;
        try { config = siteConfigForEdit(data.config, data.metadataReferences); } catch { throw new BadRequestException("SITE_CONFIG_INVALID"); }
        return { ...Object.fromEntries(baselines.map(key => [key, Number(data[key])])), config,
            extensions: data.extensions as ExtensionInput["extensions"], expectedDefinitionRevision: data.expectedDefinitionRevision as number,
            metadataReferences: data.metadataReferences,
            ...(data.confirmation === undefined ? {} : { confirmation: data.confirmation as string }) };
    }
    private async current(manager: EntityManager, revision: number): Promise<ManagedSiteConfig> {
        const state = this.project(await manager.getRepository(SiteEntity).findOne("main"));
        if (state.revision !== revision) throw new ConflictException("SITE_REVISION_CONFLICT");
        return state;
    }
    private async languageImpact(current: SiteConfig, candidate: SiteConfig,
        count: (languages: string[]) => Promise<SiteLanguageImpact["affectedLanguages"]>): Promise<SiteLanguageImpact> {
        const disabledLanguages = current.enabledLanguages.filter(language => !candidate.enabledLanguages.includes(language)).sort();
        const affectedLanguages = disabledLanguages.length ? await count(disabledLanguages) : [];
        const affectedArticles = affectedLanguages.reduce((sum, language) => sum + language.publishedArticles, 0);
        const removedCopyLanguages = disabledLanguages.filter(language => !!current.copy[language]);
        return { disabledLanguages, defaultLanguage: { before: current.defaultLanguage, after: candidate.defaultLanguage }, affectedLanguages, removedCopyLanguages, affectedArticles, requiresConfirmation: affectedArticles > 0 || removedCopyLanguages.length > 0 };
    }

    private async legacyLanguageCounts(manager: EntityManager, languages: string[]): Promise<SiteLanguageImpact["affectedLanguages"]> {
        const rows = await manager.getRepository(ArticleEntity).createQueryBuilder("article").select("article.language", "language").addSelect("COUNT(*)", "count")
            .where("article.status = :status", { status: "published" }).andWhere("article.isDeleted = :deleted", { deleted: false })
            .andWhere("article.publishedVersionId IS NOT NULL").groupBy("article.language").orderBy("article.language", "ASC").getRawMany();
        const included = new Set(languages);
        return rows.filter(row => included.has(row.language)).map(row => ({ language: row.language, publishedArticles: Number(row.count) }));
    }

    private async contentImpact(store: ContentSiteStore, req: ContentTransaction, input: SiteWriteInput) {
        await store.lock(req);
        const current = await store.current(req);
        if (current.presentationRevision !== input.expectedPresentationRevision || current.policyRevision !== input.expectedPolicyRevision) {
            throw new ConflictException("SITE_REVISION_CONFLICT");
        }
        const impact = await this.languageImpact(current.config, input.config, languages => store.publishedCounts(req, languages));
        const extensions = await store.extensionChanges(req, input, current.extensions);
        const references = await store.referenceChanges(req, input.metadataReferences, input.config, current.metadataReferences);
        const inputDigest = configurationDigest({ config: input.config, presentationRevision: current.presentationRevision, policyRevision: current.policyRevision,
            ...(input.extensions !== undefined && { extensions, definitionRevision: input.expectedDefinitionRevision }),
            ...(references.references !== undefined && { metadataReferences: references.references }) });
        const publicationMarkers = impact.disabledLanguages.map(language => [language, current.policy.publicationMarkers[language] ?? null]);
        return { current, impact, inputDigest, extensions, references, impactDigest: configurationDigest({ impact, publicationMarkers }) };
    }

    private assertConfirmation(input: SiteWriteInput, userId: string, revision: number, impact: SiteLanguageImpact, inputDigest: string, impactDigest: string) {
        if (impact.requiresConfirmation && !input.confirmation) throw new ConflictException("SITE_LANGUAGE_CONFIRMATION_REQUIRED");
        if (input.confirmation) {
            const proof = verifyConfigurationConfirmation(input.confirmation, "site-language-impact", String(userId));
            if (proof.revision !== revision || proof.inputDigest !== inputDigest || proof.effectDigest !== impactDigest) throw new ConflictException("SITE_LANGUAGE_IMPACT_CHANGED");
        }
    }

    async previewLanguageImpact(value: unknown, userId: string) {
        const input = this.input(value, true);
        if (this.content) {
            const store = this.content;
            return store.transaction(async req => {
                const { current, impact, inputDigest, impactDigest } = await this.contentImpact(store, req, input);
                await this.checkMetadataLanguageChange(current.config, input.config, req, false);
                await this.catalog.validateContentMedia(req, [], [input.config.logoUrl, input.config.seo.imageUrl]);
                const confirmation = issueConfigurationConfirmation({ aud: "site-language-impact", actorId: String(userId), revision: current.revision, inputDigest, effectDigest: impactDigest });
                return { expectedRevision: current.revision, expectedPresentationRevision: current.presentationRevision, expectedPolicyRevision: current.policyRevision, inputDigest, impactDigest, impact, confirmation };
            });
        }
        return this.storageTransactions.run(async manager => {
            const current = await this.current(manager, input.expectedRevision);
            if (current.revision >= 2147483646) throw new ServiceUnavailableException("SITE_REVISION_EXHAUSTED");
            await this.catalog.validatePublicReferences([input.config.logoUrl, input.config.seo.imageUrl], manager);
            const impact = await this.languageImpact(current.config, input.config, languages => this.legacyLanguageCounts(manager, languages)), inputDigest = configurationDigest(input.config), impactDigest = configurationDigest(impact);
            const confirmation = issueConfigurationConfirmation({ aud: "site-language-impact", actorId: String(userId), revision: current.revision, inputDigest, effectDigest: impactDigest });
            return { expectedRevision: current.revision, inputDigest, impactDigest, impact, confirmation };
        });
    }
    async update(value: unknown, userId: string): Promise<ManagedSiteConfig> {
        const input = this.input(value);
        if (this.content) {
            const store = this.content;
            return store.transaction(async req => {
                const { current, impact, inputDigest, impactDigest, extensions, references } = await this.contentImpact(store, req, input);
                this.assertConfirmation(input, userId, current.revision, impact, inputDigest, impactDigest);
                await store.trackReferences(input.config, references, extensions, req);
                await this.checkMetadataLanguageChange(current.config, input.config, req, true);
                return store.save(req, current, input.config, extensions, references.references, (transaction, owner, urls) => this.catalog.replaceContentReferences(transaction, owner, [], urls));
            });
        }
        return this.storageTransactions.run(async manager => {
            const current = await this.current(manager, input.expectedRevision);
            if (current.revision >= 2147483646) throw new ServiceUnavailableException("SITE_REVISION_EXHAUSTED");
            await this.catalog.validatePublicReferences([input.config.logoUrl, input.config.seo.imageUrl], manager);
            const impact = await this.languageImpact(current.config, input.config, languages => this.legacyLanguageCounts(manager, languages));
            this.assertConfirmation(input, userId, current.revision, impact, configurationDigest(input.config), configurationDigest(impact));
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
