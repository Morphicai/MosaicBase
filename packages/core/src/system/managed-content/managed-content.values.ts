import { isContentReferenceValue } from "@mosaic-base/site-contract";
import type { ContentReferenceResult } from "../metadata/content-reference-store";
import { publicFields, referenceField } from "./managed-content.definition";
import {
    ContentAuthoringValue, ContentFieldDefinition, ContentLocales, ContentMediaValue, ContentModelDefinition,
    ContentPublicData, ContentValues, mediaKind,
} from "./managed-content.types";

export type ReadContentAsset = (fileKey: string) => Promise<ContentMediaValue | null>;

function literal(field: ContentFieldDefinition, content: ContentValues, locale: string, locales: ContentLocales): { value: ContentAuthoringValue; language?: string } | null {
    if (!field.localized) {
        const value = Object.hasOwn(content.shared, field.key) ? content.shared[field.key] : null;
        return value == null ? null : { value };
    }
    for (const language of locale === locales.defaultLanguage ? [locale] : [locale, locales.defaultLanguage]) {
        const bucket = content.localized[language];
        if (bucket && Object.hasOwn(bucket, field.key)) return { value: bucket[field.key], language };
    }
    return null;
}

/** Resolve direct values and deduplicate media reads within a record or list response. */
export class ContentValueReader {
    private readonly files = new Map<string, Promise<ContentMediaValue | null>>();

    constructor(private readonly locales: ContentLocales, private readonly readAsset?: ReadContentAsset) {}

    referenceValues(definition: ContentModelDefinition, content: ContentValues, locale: string, publicOnly: boolean) {
        const fields = publicOnly ? publicFields(definition) : definition.fields;
        const entries = fields.flatMap(field => {
            const at = literal(field, content, locale, this.locales);
            return at && isContentReferenceValue(at.value) ? [[field, at.value] as const] : [];
        });
        return {
            fields: Object.fromEntries(entries.map(([field]) => [field.key, referenceField(field)])),
            values: Object.fromEntries(entries.map(([field, value]) => [field.key, value])),
        };
    }

    async project(definition: ContentModelDefinition, content: ContentValues, locale: string, publicOnly: boolean, references?: ContentReferenceResult) {
        const data: ContentPublicData = {};
        const fieldLocales: Record<string, string> = {};
        const fields = publicOnly ? publicFields(definition) : definition.fields;
        await Promise.all(fields.map(async field => {
            const at = literal(field, content, locale, this.locales);
            if (!at) return;
            if (isContentReferenceValue(at.value)) {
                const resolved = references?.data[field.key];
                if (resolved === undefined) return;
                data[field.key] = resolved as ContentPublicData[string];
                const language = references.fieldLocales[field.key] ?? at.language;
                if (language) fieldLocales[field.key] = language;
                return;
            }
            const kind = mediaKind(field.type);
            if (kind) {
                if (typeof at.value !== "string" || !this.readAsset) return;
                if (!this.files.has(at.value)) this.files.set(at.value, this.readAsset(at.value));
                const asset = await this.files.get(at.value);
                if (!asset || (kind !== "file" && !asset.mimeType.startsWith(kind + "/"))) return;
                data[field.key] = asset;
            } else {
                data[field.key] = at.value;
            }
            if (at.language) fieldLocales[field.key] = at.language;
        }));
        return { data, fieldLocales };
    }
}
