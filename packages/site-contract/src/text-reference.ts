import type { MetadataReference, MetadataTextValue, TextReferencePart, TranslationReference } from "./content-references";
import { canonicalLanguageTag } from "./index";

export const TRANSLATION_NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
export const TRANSLATION_KEY = /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/;
const PARAMETER = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const PLACEHOLDER = /\{([a-zA-Z][a-zA-Z0-9_]{0,39})\}/g;
const METADATA_GROUP = /^[a-z][a-z0-9-]{0,39}(?:\.[a-z][a-z0-9-]{0,39}){0,3}$/;
const METADATA_FIELD = /^[a-z][a-zA-Z0-9_-]{0,63}$/;
const METADATA_SCOPE = /^(shared|app:[a-z][a-z0-9-]{0,49})$/;
const MAX_FRAGMENTS = 100;
const MAX_FRAGMENT_LENGTH = 8192;

function record(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isMetadataTextReference(value: unknown): value is MetadataReference {
    return record(value) && value.kind === "ref" && typeof value.scope === "string" && METADATA_SCOPE.test(value.scope) &&
        typeof value.group === "string" && METADATA_GROUP.test(value.group) &&
        typeof value.field === "string" && METADATA_FIELD.test(value.field) &&
        (value.language === undefined || (typeof value.language === "string" && Boolean(canonicalLanguageTag(value.language)))) &&
        Object.keys(value).every(key => ["kind", "scope", "group", "field", "language"].includes(key));
}

export function isTranslationReference(value: unknown): value is TranslationReference {
    return record(value) && value.kind === "message" &&
        typeof value.namespace === "string" && TRANSLATION_NAMESPACE.test(value.namespace) &&
        typeof value.key === "string" && TRANSLATION_KEY.test(value.key) &&
        record(value.fallback) && typeof value.fallback.text === "string" && !!value.fallback.text.trim() &&
        value.fallback.text.length <= MAX_FRAGMENT_LENGTH && typeof value.fallback.locale === "string" &&
        Boolean(canonicalLanguageTag(value.fallback.locale)) &&
        Object.keys(value.fallback).every(key => key === "text" || key === "locale") &&
        (value.parameters === undefined || (record(value.parameters) && Object.keys(value.parameters).length <= 20 &&
            Object.entries(value.parameters).every(([key, part]) => PARAMETER.test(key) &&
                (typeof part === "string" ? part.length <= MAX_FRAGMENT_LENGTH : isMetadataTextReference(part))))) &&
        Object.keys(value).every(key => ["kind", "namespace", "key", "fallback", "parameters"].includes(key));
}

export type TextReference = MetadataReference | MetadataTextValue | TranslationReference;

export function isTextReference(value: unknown): value is TextReference {
    return isMetadataTextReference(value) || isTranslationReference(value) ||
        (record(value) && value.kind === "text" && Object.keys(value).every(key => key === "kind" || key === "parts") &&
            Array.isArray(value.parts) && value.parts.length <= MAX_FRAGMENTS &&
            value.parts.every(part => typeof part === "string" ? part.length <= MAX_FRAGMENT_LENGTH :
                isMetadataTextReference(part) || isTranslationReference(part)));
}

export function isPublicTextReference(value: unknown, maxLength: number): value is TextReference {
    if (!isTextReference(value)) return false;
    const parts = value.kind === "text" ? value.parts : [value];
    if (parts.every(part => typeof part === "string")) {
        const text = parts.join("");
        return !!text.trim() && text.length <= maxLength;
    }
    return parts.every(part => {
        if (typeof part === "string") return part.length <= maxLength;
        if (part.kind === "ref") return part.scope === "shared";
        return part.fallback.text.length <= maxLength && Object.values(part.parameters ?? {}).every(
            parameter => typeof parameter === "string" || parameter.scope === "shared",
        );
    });
}

export type ResolvedText = { text: string; locale?: string };
export type TextReferenceReader = {
    metadata(reference: MetadataReference, locale: string): Promise<ResolvedText | undefined>;
    messages(namespace: string, locale: string): Promise<Record<string, string>>;
};

export function interpolateMessage(template: string, parameters: Record<string, string>): string | undefined {
    let missing = false;
    const text = template.replace(PLACEHOLDER, (_, key: string) => {
        if (Object.prototype.hasOwnProperty.call(parameters, key)) return parameters[key];
        missing = true;
        return "";
    });
    return missing ? undefined : text;
}

export function createTextReferenceResolver(reader: TextReferenceReader, locale: string, defaultLocale: string) {
    const messages = new Map<string, Promise<Record<string, string>>>();
    const metadata = new Map<string, Promise<ResolvedText | undefined>>();
    const languages = [...new Set([locale, defaultLocale].filter(Boolean))];

    function readMetadata(reference: MetadataReference, language: string) {
        const key = JSON.stringify([reference.scope, reference.group, reference.field, reference.language ?? language]);
        if (!metadata.has(key)) metadata.set(key, reader.metadata(reference, language).catch(() => undefined));
        return metadata.get(key)!;
    }

    async function readMessage(reference: TranslationReference, maxLength: number) {
        for (const language of languages) {
            const address = JSON.stringify([reference.namespace, language]);
            if (!messages.has(address)) messages.set(address, reader.messages(reference.namespace, language).catch(() => ({})));
            const entries = await messages.get(address)!;
            if (!Object.prototype.hasOwnProperty.call(entries, reference.key) || !entries[reference.key].trim()) continue;
            const template = entries[reference.key];
            const names = new Set([...template.matchAll(PLACEHOLDER)].map(match => match[1]));
            const parameters = Object.fromEntries(await Promise.all(
                Object.entries(reference.parameters ?? {}).filter(([key]) => names.has(key)).map(async ([key, source]) =>
                    [key, typeof source === "string" ? source : (await readMetadata(source, language))?.text] as const),
            ).then(entries => entries.filter((entry): entry is readonly [string, string] => entry[1] !== undefined)));
            const text = interpolateMessage(template, parameters);
            if (text?.trim() && text.length <= maxLength) return { text, locale: language };
        }
        return reference.fallback;
    }

    function resolvePart(part: TextReferencePart, maxLength: number) {
        if (typeof part === "string") return { text: part, locale: undefined };
        return part.kind === "ref" ? readMetadata(part, locale) : readMessage(part, maxLength);
    }

    return async (value: string | TextReference, maxLength: number, fallback?: ResolvedText): Promise<ResolvedText | undefined> => {
        const parts = typeof value === "object" && value.kind === "text" ? value.parts : [value];
        const resolved = await Promise.all(parts.map(part => resolvePart(part, maxLength)));
        if (resolved.some(part => part === undefined)) return fallback;
        const text = resolved.map(part => part!.text).join("");
        if (!text.trim() || text.length > maxLength) return fallback;
        const languages = new Set(resolved.flatMap(part => part?.locale ? [part.locale] : []));
        return { text, ...(languages.size === 1 && { locale: [...languages][0] }) };
    };
}
