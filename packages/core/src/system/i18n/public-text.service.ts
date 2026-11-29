import { Injectable } from "@nestjs/common";
import { canonicalLanguageTag, createTextReferenceResolver, type MetadataReference, type ResolvedText, type TextReference } from "@mosaic-base/site-contract";
import { MetadataService } from "../metadata/metadata.service";
import { SiteService } from "../site/site.service";
import { I18nService } from "./i18n.service";

export const PUBLIC_LABEL_MAX_LENGTH = 100;

@Injectable()
export class PublicTextService {
    constructor(private readonly i18n: I18nService, private readonly metadata: MetadataService, private readonly site: SiteService) {}

    async resolve(values: Array<TextReference | null>, requested?: string): Promise<Array<ResolvedText | null>> {
        if (values.every(value => value === null)) return values.map(() => null);
        const policy = await this.site.get().catch(() => ({
            enabledLanguages: ["en-US", "zh-CN"], defaultLanguage: "en-US",
        }));
        const locale = canonicalLanguageTag(requested) ?? policy.defaultLanguage;
        const references = new Map<string, MetadataReference>();
        const address = (ref: MetadataReference) => JSON.stringify([ref.scope, ref.group, ref.field, ref.language]);
        for (const value of values) {
            if (!value) continue;
            for (const part of value.kind === "text" ? value.parts : [value]) {
                if (typeof part === "string") continue;
                if (part.kind === "ref") references.set(address(part), part);
                else for (const parameter of Object.values(part.parameters ?? {}))
                    if (typeof parameter !== "string") references.set(address(parameter), parameter);
            }
        }
        const fields = Object.fromEntries([...references.keys()].map(key => [key, { type: "text" as const }]));
        const metadata = new Map<string, ReturnType<MetadataService["resolveContentValues"]>>();
        const resolve = createTextReferenceResolver({
            messages: async (namespace, language) => (await this.i18n.publicReadResolved(namespace, language, true)).messages,
            metadata: async (ref, language) => {
                if (!this.metadata.available) return undefined;
                const selected = policy.enabledLanguages.includes(language) ? language : policy.defaultLanguage;
                if (!metadata.has(selected)) metadata.set(selected, this.metadata.resolveContentValues(
                    fields, Object.fromEntries(references), { locale: selected, policy },
                ));
                const { data, fieldLocales } = await metadata.get(selected)!;
                const key = address(ref);
                const text = data[key];
                return typeof text === "string" ? { text, locale: fieldLocales[key] } : undefined;
            },
        }, locale, policy.defaultLanguage);
        return Promise.all(values.map(async value => value ? (await resolve(value, PUBLIC_LABEL_MAX_LENGTH)) ?? null : null));
    }
}
