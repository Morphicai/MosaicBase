import { ConflictException, ServiceUnavailableException } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { defaultSiteConfig, parseSiteConfig, resolveSiteConfig, SiteConfig } from "@mosaic-base/site-contract";
import { configurationDigest } from "../../shared/utils/configuration-confirmation";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { nativeReferences, referenceValue, type NativeReferences } from "../content-engine/native-field-references";
import { applySystemExtensions, publicSystemExtensions, SITE_MODEL_KEY, systemExtensionFields, type ExtensionInput, type ExtensionValues } from "../content-engine/system-content-models";
import type { MetadataService } from "../metadata/metadata.service";
import { siteReferenceFields, siteReferencePlans, withSiteReferences } from "./site-field-references";
import { SITE_POLICY, SITE_PRESENTATION } from "./site-content-model";

export interface ContentSiteSeed {
    installationId: string;
    siteName?: string;
    siteDescription?: string;
}

interface SiteDocument {
    id: number;
    installationId: string;
    revision: number;
}

type PresentationFields = { logoUrl: string; seoImageUrl: string; copy: SiteConfig["copy"] };
type PolicyFields = Pick<SiteConfig, "publicUrl" | "defaultLanguage" | "enabledLanguages">;
type Presentation = SiteDocument & PresentationFields & { extensions?: ExtensionValues; metadataReferences?: NativeReferences };
type Policy = SiteDocument & PolicyFields & { publicationMarkers: Record<string, string> };

const key = "main";
const mediaOwner = { kind: "site", key } as const;
const limit = 2147483646;

function presentationOf(config: SiteConfig): PresentationFields {
    return { logoUrl: config.logoUrl, seoImageUrl: config.seo.imageUrl, copy: config.copy };
}

function policyOf(config: PolicyFields): PolicyFields {
    return { publicUrl: config.publicUrl, defaultLanguage: config.defaultLanguage, enabledLanguages: config.enabledLanguages };
}

function defaultConfig(): SiteConfig {
    return parseSiteConfig(defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086"));
}

function revision(current: number) {
    if (current >= limit) throw new ServiceUnavailableException("SITE_REVISION_EXHAUSTED");
    return current + 1;
}

export class ContentSiteStore {
    private metadata?: MetadataService;

    constructor(private readonly engine: ContentEngine) {}

    registerMetadataReferences(metadata: MetadataService) { this.metadata = metadata; }

    transaction<T>(work: (req: ContentTransaction) => Promise<T>) {
        return this.engine.transaction(work);
    }

    async lock(req: ContentTransaction): Promise<void> {
        // All publication and site changes acquire this lock before the media or article locks.
        await this.engine.queryTransaction(req, "select pg_advisory_xact_lock(1942869115, 1)");
    }

    async lockLanguages(req: ContentTransaction): Promise<void> {
        await this.engine.queryTransaction(req, "select pg_advisory_xact_lock_shared(1942869115, 1)");
    }

    async languages(req: ContentTransaction): Promise<Pick<SiteConfig, "enabledLanguages" | "defaultLanguage">> {
        const policy = await this.document<Policy>(SITE_POLICY, req);
        return policy ?? defaultConfig();
    }

    private async document<T>(collection: string, req?: ContentTransaction): Promise<T | undefined> {
        const { docs } = await this.engine.localApi().find<T>({
            collection, where: { key: { equals: key } }, limit: 1, depth: 0, overrideAccess: true, req,
        });
        return docs[0];
    }

    private async documents(req: ContentTransaction) {
        const policy = await this.document<Policy>(SITE_POLICY, req);
        const presentation = await this.document<Presentation>(SITE_PRESENTATION, req);
        if (policy?.installationId !== presentation?.installationId) throw new ServiceUnavailableException("CONTENT_SITE_INSTALLATION_MISMATCH");
        return policy && presentation ? { policy, presentation } : undefined;
    }

    private project(state: { policy: Policy; presentation: Presentation }) {
        const { policy, presentation } = state;
        const config = parseSiteConfig({ ...policyOf(policy), logoUrl: presentation.logoUrl ?? "", seo: { imageUrl: presentation.seoImageUrl ?? "" }, copy: presentation.copy });
        return { config, presentationRevision: presentation.revision, policyRevision: policy.revision, revision: presentation.revision + policy.revision - 1,
            ...(presentation.extensions && { extensions: presentation.extensions }),
            ...(presentation.metadataReferences && { metadataReferences: presentation.metadataReferences }) };
    }

    async getManaged() {
        return this.engine.transaction(async req => {
            const state = await this.documents(req);
            return state ? this.project(state) : { config: defaultConfig(), revision: 0, presentationRevision: 0, policyRevision: 0 };
        }, true);
    }

    async getResolved(requested?: string) {
        return this.engine.transaction(async req => {
            const state = await this.documents(req);
            const config = state ? this.project(state).config : defaultConfig();
            const original = resolveSiteConfig(config, requested);
            if (!state?.presentation.metadataReferences || !this.metadata?.available) return original;
            const schema = await systemExtensionFields(this.engine, SITE_MODEL_KEY, req);
            const { shared, localized } = siteReferencePlans(config, schema, state.presentation.metadataReferences);
            const plans = [shared, localized.find(item => item.locale === original.language)].filter(plan => plan && Object.keys(plan.values).length);
            const resolved = await this.metadata.resolveContentPlans(plans, req, config);
            return withSiteReferences(config, requested, Object.assign({}, ...plans.map(plan => plan.values)),
                Object.assign({}, ...resolved.map(result => result.data)));
        }, true);
    }

    async publicExtensions() {
        return this.engine.transaction(async req => {
            const state = await this.documents(req);
            if (!state) return {};
            const schema = await systemExtensionFields(this.engine, SITE_MODEL_KEY, req);
            const direct = publicSystemExtensions(schema, state.presentation.extensions) ?? {};
            if (!this.metadata?.available) return direct;
            const config = this.project(state).config;
            const { shared: plan } = siteReferencePlans(config, schema, undefined, state.presentation.extensions);
            const { data } = await this.metadata.resolveContentValues(plan.fields, plan.values, { locale: plan.locale, policy: config }, req);
            return Object.fromEntries(schema.fields.filter(field => field.public).flatMap(({ key }) => {
                const resolved = referenceValue(plan.values, data, `extensions.${key}`, direct[key], undefined);
                return resolved === undefined ? [] : [[key, resolved]];
            }));
        }, true);
    }

    async extensionChanges(req: ContentTransaction, input: ExtensionInput, current?: ExtensionValues) {
        if (input.extensions === undefined) return current;
        const schema = await systemExtensionFields(this.engine, SITE_MODEL_KEY, req, true);
        return applySystemExtensions(schema, input, current);
    }

    async referenceChanges(req: ContentTransaction, raw: unknown, config: SiteConfig, existing?: NativeReferences) {
        const schema = await systemExtensionFields(this.engine, SITE_MODEL_KEY, req, true);
        const fields = siteReferenceFields(config);
        const references = raw === undefined
            ? existing && Object.fromEntries(Object.entries(existing).filter(([path]) => Object.hasOwn(fields, path)))
            : nativeReferences(raw, fields);
        return { references, schema };
    }

    async trackReferences(config: SiteConfig, state: Awaited<ReturnType<ContentSiteStore["referenceChanges"]>>, extensions: ExtensionValues, req: ContentTransaction) {
        if (!this.metadata?.available && Object.keys(state.references ?? {}).length) throw new ServiceUnavailableException("CONTENT_REFERENCES_UNAVAILABLE");
        if (this.metadata?.available) {
            const { shared, localized } = siteReferencePlans(config, state.schema, state.references, extensions);
            await this.metadata.trackContentValues("site/main", [shared, ...localized], req, config);
        }
    }

    async current(req: ContentTransaction) {
        const state = await this.documents(req);
        if (!state) throw new ServiceUnavailableException("CONTENT_SITE_NOT_INITIALIZED");
        return { ...state, ...this.project(state) };
    }

    async initialize(req: ContentTransaction, seed: ContentSiteSeed): Promise<void> {
        await this.lock(req);
        const state = await this.documents(req);
        if (state) {
            if (state.policy.installationId !== seed.installationId) throw new ServiceUnavailableException("CONTENT_SITE_INSTALLATION_MISMATCH");
            return;
        }
        const config = defaultConfig();
        const copy = config.copy[config.defaultLanguage];
        copy.name = seed.siteName?.trim() || copy.name;
        copy.description = seed.siteDescription?.trim() || copy.description;
        const normalized = parseSiteConfig(config);
        const common = { key, installationId: seed.installationId, revision: 1 };
        const api = this.engine.localApi();
        await api.create({ collection: SITE_POLICY, data: { ...common, ...policyOf(normalized), publicationMarkers: {} }, overrideAccess: true, req });
        await api.create({ collection: SITE_PRESENTATION, data: { ...common, ...presentationOf(normalized) }, overrideAccess: true, req });
    }

    async assertPair(installationId?: string): Promise<void> {
        await this.engine.transaction(async req => {
            const state = await this.documents(req);
            if (!state) throw new ServiceUnavailableException("CONTENT_SITE_NOT_INITIALIZED");
            if (state.policy.installationId !== installationId) throw new ServiceUnavailableException("CONTENT_SITE_INSTALLATION_MISMATCH");
        }, true);
    }

    async notePublication(req: ContentTransaction, language: string): Promise<void> {
        const policy = await this.document<Policy>(SITE_POLICY, req);
        if (!policy) throw new ServiceUnavailableException("CONTENT_SITE_NOT_INITIALIZED");
        await this.update<Policy>(SITE_POLICY, policy, { publicationMarkers: { ...policy.publicationMarkers, [language]: randomUUID() } }, req);
    }

    async publishedCounts(req: ContentTransaction, languages: string[]) {
        if (!languages.length) return [];
        const rows = await this.engine.queryTransaction<{ language: string; count: string }>(req,
            "select language, count(*) from mosaic_articles where _status = 'published' and language = any($1::text[]) group by language order by language", [languages]);
        return rows.map(row => ({ language: row.language, publishedArticles: Number(row.count) }));
    }

    private async update<T extends SiteDocument>(collection: string, previous: SiteDocument, data: object, req: ContentTransaction): Promise<T> {
        const saved = await this.engine.localApi().db.updateOne<T>({
            collection, where: { and: [{ id: { equals: previous.id } }, { revision: { equals: previous.revision } }] },
            options: { atomic: true }, data, req,
        });
        if (!saved) throw new ConflictException("SITE_REVISION_CONFLICT");
        return saved;
    }

    async save(req: ContentTransaction, current: Awaited<ReturnType<ContentSiteStore["current"]>>, config: SiteConfig, extensions: ExtensionValues | null | undefined,
        metadataReferences: NativeReferences | undefined,
        replaceReferences: (req: ContentTransaction, owner: typeof mediaOwner, urls: string[]) => Promise<unknown>) {
        const presentation = presentationOf(config), policy = policyOf(config);
        let nextPresentation = current.presentation, nextPolicy = current.policy;
        const presentationChanged = configurationDigest(presentation) !== configurationDigest(presentationOf(current.config));
        if (presentationChanged || configurationDigest(extensions ?? null) !== configurationDigest(current.extensions ?? null) ||
            configurationDigest(metadataReferences ?? null) !== configurationDigest(current.metadataReferences ?? null)) {
            if (presentationChanged) await replaceReferences(req, mediaOwner, [presentation.logoUrl, presentation.seoImageUrl]);
            nextPresentation = await this.update<Presentation>(SITE_PRESENTATION, current.presentation,
                { ...presentation, extensions: extensions ?? null, metadataReferences: metadataReferences ?? null, revision: revision(current.presentation.revision) }, req);
        }
        if (configurationDigest(policy) !== configurationDigest(policyOf(current.config))) {
            nextPolicy = await this.update<Policy>(SITE_POLICY, current.policy, { ...policy, revision: revision(current.policy.revision) }, req);
        }
        return this.project({ policy: nextPolicy, presentation: nextPresentation });
    }
}
