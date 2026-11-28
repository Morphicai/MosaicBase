import { ConflictException } from "@nestjs/common";
import type { MetadataReference, SiteConfig } from "@mosaic-base/site-contract";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { ContentReferenceFields, normalizeContentReferenceValue, referencesForValue } from "./content-reference-values";
import type { Dependency, MetadataScope } from "./metadata-values";

export type ReferencePolicy = Pick<SiteConfig, "enabledLanguages" | "defaultLanguage">;
export type ReferenceAudience = "public" | { appKey: string };
export type ContentReferenceOptions = {
    locale: string;
    audience?: ReferenceAudience;
    policy?: ReferencePolicy;
};
export type ContentReferencePlan = Omit<ContentReferenceOptions, "policy"> & {
    fields: ContentReferenceFields;
    values: Record<string, unknown>;
    queryKeys?: string[];
    projectionLocale?: string;
    useDefaultLocale?: boolean;
    eachEnabledLocale?: boolean;
    fallbackToDefaultLocale?: boolean;
    localizedValues?: Record<string, Record<string, unknown>>;
    enforce?: boolean;
};
export type ContentReferenceResult = {
    data: Record<string, unknown>;
    fieldLocales: Record<string, string>;
    issues: Record<string, string>;
    pins: Dependency[];
};
type Resolve = (plans: ContentReferencePlan[], req: ContentTransaction, policy: ReferencePolicy) => Promise<ContentReferenceResult[]>;

const valueAt = (bucket: Record<string, unknown>, key: string): unknown => Object.hasOwn(bucket, key) ? bucket[key] : undefined;

export function metadataAddress(scope: MetadataScope, key: string) {
    return `groups/${scope}/${key}`;
}

export function referenceAddress(reference: MetadataReference) {
    return metadataAddress(reference.scope, reference.group);
}

function trackedPlan(plan: ContentReferencePlan) {
    const fields: ContentReferenceFields = {};
    const values: Record<string, unknown> = {};
    const localizedValues: Record<string, Record<string, unknown>> = {};
    const references: MetadataReference[] = [];
    for (const [key, field] of Object.entries(plan.fields)) {
        const value = normalizeContentReferenceValue(valueAt(plan.values, key), field);
        const translated = Object.entries(plan.localizedValues ?? {}).flatMap(([locale, bucket]) =>
            Object.hasOwn(bucket, key) ? [[locale, normalizeContentReferenceValue(bucket[key], field)] as const] : []);
        const found = [value, ...translated.map(([, value]) => value)].flatMap(value => referencesForValue(value, field));
        if (!found.length) continue;
        references.push(...found);
        fields[key] = field;
        if (value !== undefined) values[key] = value;
        for (const [locale, item] of translated) (localizedValues[locale] ??= {})[key] = item;
    }
    return { plan: { ...plan, fields, values, ...(plan.localizedValues && { localizedValues }) }, references };
}

function expandPlans(plans: ContentReferencePlan[], policy: ReferencePolicy) {
    return plans.flatMap(plan => {
        if (!plan.eachEnabledLocale) return [plan];
        return policy.enabledLanguages.map(locale => ({ ...plan, locale, useDefaultLocale: false,
            values: { ...plan.values, ...(plan.fallbackToDefaultLocale !== false && plan.localizedValues?.[policy.defaultLanguage]),
                ...plan.localizedValues?.[locale] } }));
    });
}

/** Reference plans and projections are derived from a consumer's effective version. */
export class ContentReferenceStore {
    constructor(private readonly engine: ContentEngine, private readonly resolve: Resolve) {}

    async track(consumer: string, plans: ContentReferencePlan[], req: ContentTransaction, policy: ReferencePolicy) {
        const tracked = plans.map(trackedPlan).filter(item => item.references.length);
        const effective = expandPlans(plans, policy);
        if (!tracked.length) {
            await this.clear(consumer, req);
            return this.resolve(effective, req, policy);
        }
        const resolved = await this.resolve(effective, req, policy);
        await this.replaceProjection(consumer, effective, resolved, req, policy, true);
        await this.engine.queryTransaction(req, `
            INSERT INTO mosaic_content_reference_consumers (consumer, plans) VALUES ($1, $2::jsonb)
            ON CONFLICT (consumer) DO UPDATE SET plans = EXCLUDED.plans
        `, [consumer, JSON.stringify(tracked.map(item => item.plan))]);
        await this.engine.queryTransaction(req, "DELETE FROM mosaic_metadata_dependencies WHERE consumer = $1", [consumer]);
        const sources = [...new Set(tracked.flatMap(item => item.references.map(referenceAddress)))];
        await this.engine.queryTransaction(req, `
            INSERT INTO mosaic_metadata_dependencies (consumer, source)
            SELECT $1, unnest($2::text[])
        `, [consumer, sources]);
        return resolved;
    }

    async clear(consumer: string, req: ContentTransaction) {
        await this.engine.queryTransaction(req, `
            WITH paths AS (DELETE FROM mosaic_metadata_dependencies WHERE consumer = $1),
                projections AS (DELETE FROM mosaic_content_reference_projections WHERE consumer = $1)
            DELETE FROM mosaic_content_reference_consumers WHERE consumer = $1
        `, [consumer]);
    }

    async refresh(source: string | null, req: ContentTransaction, policy: ReferencePolicy, showImpact = false, commit = true) {
        const rows = await this.engine.queryTransaction<{ consumer: string; plans: ContentReferencePlan[] }>(req, `
            SELECT c.consumer, c.plans FROM mosaic_content_reference_consumers c
            ${source === null ? "" : "JOIN mosaic_metadata_dependencies d ON d.consumer = c.consumer WHERE d.source = $1"}
            ORDER BY c.consumer
        `, source === null ? [] : [source]);
        const expanded = rows.map(row => ({ ...row, plans: expandPlans(row.plans, policy) }));
        const resolved = await this.resolve(expanded.flatMap(row => row.plans), req, policy);
        let offset = 0;
        for (const { consumer, plans } of expanded) {
            await this.replaceProjection(consumer, plans, resolved.slice(offset, offset + plans.length), req, policy, showImpact, commit);
            offset += plans.length;
        }
    }

    private async replaceProjection(consumer: string, plans: ContentReferencePlan[], results: ContentReferenceResult[],
        req: ContentTransaction, policy: ReferencePolicy, showImpact: boolean, commit = true) {
        const projections = plans.flatMap((plan, index) => {
            const locale = plan.useDefaultLocale ? policy.defaultLanguage : plan.locale;
            if (!policy.enabledLanguages.includes(locale)) return [];
            const result = results[index];
            for (const [key, field] of Object.entries(plan.fields)) {
                if (!field.required || plan.enforce === false || Object.hasOwn(result.data, key)) continue;
                const allValues = [valueAt(plan.values, key), ...Object.values(plan.localizedValues ?? {}).map(bucket => valueAt(bucket, key))];
                if (!allValues.some(value => referencesForValue(normalizeContentReferenceValue(value, field), field).length)) continue;
                throw new ConflictException({
                    code: "METADATA_REQUIRED_BINDING",
                    ...(showImpact && { position: consumer, field: key, locale,
                        message: result.issues[key] ?? "Required referenced value is unavailable" }),
                });
            }
            return (plan.queryKeys ?? []).flatMap(field => {
                const descriptor = plan.fields[field];
                if (!descriptor || !referencesForValue(normalizeContentReferenceValue(valueAt(plan.values, field), descriptor), descriptor).length) return [];
                return [{ locale: plan.projectionLocale ?? locale, field, value: result.data[field] ?? null }];
            });
        });
        if (!commit) return;
        await this.engine.queryTransaction(req, "DELETE FROM mosaic_content_reference_projections WHERE consumer = $1", [consumer]);
        if (projections.length) {
            await this.engine.queryTransaction(req, `
                INSERT INTO mosaic_content_reference_projections (consumer, locale, field, value)
                SELECT $1, p.locale, p.field, COALESCE(p.value, 'null'::jsonb)
                FROM jsonb_to_recordset($2::jsonb) AS p(locale text, field text, value jsonb)
            `, [consumer, JSON.stringify(projections)]);
        }
    }
}
