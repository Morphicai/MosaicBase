import type { MetadataReference } from "@mosaic-base/site-contract";
import type { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import { ContentReferencePlan, ContentReferenceResult, referenceAddress, ReferencePolicy } from "./content-reference-store";
import { normalizeContentReferenceValue, projectContentReferenceValue, referencesForValue } from "./content-reference-values";
import { check, Dependency, InvalidMetadata, MetadataGroup, MediaValue, MetadataScope, projectValue } from "./metadata-values";

type ReadMedia = (url: string) => Promise<MediaValue | null>;
type Source = { address: string; version: number; content: MetadataGroup };

export function readPublishedReferenceSources(engine: ContentEngine, req: ContentTransaction, addresses: string[]) {
    if (!addresses.length) return Promise.resolve([]);
    return engine.queryTransaction<Source>(req, `
        SELECT d.address, v.id AS version, v.content FROM mosaic_metadata d
        JOIN mosaic_metadata_versions v ON v.id = d.published_version AND v.document_id = d.id
        WHERE d.address = ANY ($1::text[])
    `, [addresses]);
}

function preparedPlan(plan: ContentReferencePlan, policy: ReferencePolicy) {
    const locale = plan.useDefaultLocale ? policy.defaultLanguage : plan.locale;
    const issues: Record<string, string> = Object.create(null);
    const entries = policy.enabledLanguages.includes(locale)
        ? Object.entries(plan.fields).flatMap(([key, field]) => {
            try {
                const value = normalizeContentReferenceValue(Object.hasOwn(plan.values, key) ? plan.values[key] : undefined, field);
                return [{ key, field, value, references: referencesForValue(value, field) }];
            } catch (error) {
                if (!(error instanceof InvalidMetadata)) throw error;
                issues[key] = error.message;
                return [];
            }
        })
        : [];
    return { entries, locale, audience: plan.audience ?? "public", issues };
}

export async function resolveReferencePlans(plans: ContentReferencePlan[], policy: ReferencePolicy,
    load: (addresses: string[]) => Promise<Source[]>, assets: ReadMedia, activeScope: (scope: MetadataScope) => Promise<boolean>) {
    const prepared = plans.map(plan => preparedPlan(plan, policy));
    const addresses = [...new Set(prepared.flatMap(plan => plan.entries.flatMap(entry => entry.references.map(referenceAddress))))];
    const sources = new Map((await load(addresses)).map(source => [source.address, source]));
    const active = new Map<MetadataScope, Promise<boolean>>();
    return Promise.all(prepared.map(async ({ entries, locale, audience, issues }): Promise<ContentReferenceResult> => {
        const pins = new Map<string, Dependency>();
        const read = async (ref: MetadataReference) => {
            const address = referenceAddress(ref);
            if (ref.scope !== "shared") {
                check(audience !== "public" && ref.scope === "app:" + audience.appKey, "Metadata source is unavailable to the audience");
                if (!active.has(ref.scope)) active.set(ref.scope, activeScope(ref.scope));
                check(await active.get(ref.scope), "Metadata source is unavailable to the audience");
            }
            const source = sources.get(address);
            check(source && (ref.scope !== "shared" || source.content.public), "Metadata source is unavailable to the audience");
            const { content, version } = source;
            const field = Object.hasOwn(content.fields, ref.field) ? content.fields[ref.field] : undefined;
            check(field && (ref.scope !== "shared" || content.public && field.public), "Metadata field is unavailable to the audience");
            const requested = ref.language ?? locale;
            check(policy.enabledLanguages.includes(requested), "Metadata language is not enabled");
            const languages = ref.language ? [requested] : [...new Set([requested, policy.defaultLanguage])];
            const language = field.localized ? languages.find(language => Object.hasOwn(content.localized[language] ?? {}, ref.field)) : undefined;
            const values = field.localized ? content.localized[language] : content.shared;
            check(values && Object.hasOwn(values, ref.field), "Metadata field has no value");
            const value = await projectValue(field, values[ref.field], assets);
            const pin = pins.get(address) ?? { address, version, fields: [], languages: [] };
            if (!pin.fields.includes(ref.field)) pin.fields.push(ref.field);
            if (language && !pin.languages.includes(language)) pin.languages.push(language);
            pins.set(address, pin);
            return { type: field.type, value, language };
        };
        const values = await Promise.all(entries.map(async ({ key, field, value }) =>
            [key, await projectContentReferenceValue(value, field, read, issues, key)] as const));
        return {
            data: Object.fromEntries(values.filter(([, result]) => result.value !== undefined).map(([key, result]) => [key, result.value])),
            fieldLocales: Object.fromEntries(values.filter(([, result]) => result.language).map(([key, result]) => [key, result.language])),
            issues, pins: [...pins.values()],
        };
    }));
}
