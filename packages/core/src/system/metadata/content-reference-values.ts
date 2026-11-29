import {
    canonicalLanguageTag, ContentReferenceField, convertMetadataValue, isContentReferenceValue, MetadataReference,
} from "@mosaic-base/site-contract";
import { keyFromPublicUrl } from "../oss/file-key";
import { inlineContentValues, renderArticleMetadata } from "./article-metadata";
import { check, InvalidMetadata, keyOf, link, map, mediaType, scopeOf, valueFor, ValueType } from "./metadata-values";

type SourceValue = { value: unknown; type: ValueType; language?: string };
type ReadSource = (reference: MetadataReference) => Promise<SourceValue>;
type Projection = { value: unknown; language?: string };

export type ContentReferenceFields = Record<string, ContentReferenceField>;

const FIELD_KEY = /^[a-z][a-zA-Z0-9_-]{0,63}$/;

function referenceOf(input: unknown): MetadataReference {
    const ref = map(input, ["kind", "scope", "group", "field", "language"]);
    check(ref.kind === "ref" && typeof ref.field === "string" && FIELD_KEY.test(ref.field), "Invalid metadata reference");
    const language = ref.language === undefined ? undefined : canonicalLanguageTag(ref.language);
    check(ref.language === undefined || language, "Invalid reference language");
    return { kind: "ref", scope: scopeOf(ref.scope), group: keyOf(ref.group), field: ref.field, ...(language && { language }) };
}

function part(input: unknown) {
    if (typeof input !== "string") return referenceOf(input);
    check(input.length <= 8192, "Reference fragment is too long");
    return input;
}

function arrayOfParts(input: unknown) {
    check(Array.isArray(input) && input.length <= 100, "Expected at most 100 reference fragments");
    return input.map(part);
}

/** Check expression shape independently of source availability, so a valid draft can be saved. */
export function normalizeContentReferenceValue(input: unknown, field: ContentReferenceField): unknown {
    if (isContentReferenceValue(input)) {
        switch (input.kind) {
            case "ref":
                return referenceOf(input);
            case "text": {
                check(field.type === "text", "Text fragments require a text field");
                const node = map(input, ["kind", "parts"]);
                return { kind: "text", parts: arrayOfParts(node.parts) };
            }
            case "url": {
                check(field.type === "link", "URL fragments require a link field");
                const node = map(input, ["kind", "base", "path", "query"]);
                const base = valueFor(field, node.base, "output");
                check(typeof base === "string", "URL fragments require a base URL");
                const query = node.query === undefined ? undefined : Object.entries(map(node.query));
                check(!query || query.length <= 100, "Too many URL query parameters");
                return { kind: "url", base, ...(node.path !== undefined && { path: arrayOfParts(node.path) }),
                    ...(query && { query: Object.fromEntries(query.map(([key, value]) => {
                        check(key.length > 0 && key.length <= 200, "Invalid URL query parameter name");
                        return [key, part(value)];
                    })) }) };
            }
        }
    }
    if (input === null || input === undefined) return input;
    if (field.type === "richText" && typeof input === "string") {
        inlineContentValues(input);
        return input;
    }
    if (field.type === "object") {
        return Object.fromEntries(Object.entries(map(input, Object.keys(field.fields))).map(([key, value]) =>
            [key, at(key, () => normalizeContentReferenceValue(value, field.fields[key]))]));
    }
    if (field.type === "list") {
        check(Array.isArray(input) && input.length <= (field.maxItems ?? 200), "Expected a list of an allowed size");
        return input.map((value, index) => at(String(index), () => normalizeContentReferenceValue(value, field.items)));
    }
    check(typeof input !== "object" || mediaType(field.type), "Expected a direct value or a reference");
    return input;
}

function at<T>(segment: string, work: () => T): T {
    try { return work(); } catch (error) {
        if (!(error instanceof InvalidMetadata)) throw error;
        throw new InvalidMetadata(segment + ": " + error.message);
    }
}

export function contentReferences(input: unknown): MetadataReference[] {
    if (isContentReferenceValue(input)) {
        switch (input.kind) {
            case "ref":
                return [input];
            case "text":
                return input.parts.flatMap(contentReferences);
            case "url":
                return [...(input.path ?? []), ...Object.values(input.query ?? {})].flatMap(contentReferences);
        }
    }
    if (Array.isArray(input)) return input.flatMap(contentReferences);
    return input && typeof input === "object" ? Object.values(input).flatMap(contentReferences) : [];
}

export function referencesForValue(input: unknown, field: ContentReferenceField): MetadataReference[] {
    if (field.type === "richText" && typeof input === "string") return Object.values(inlineContentValues(input).values);
    if (Array.isArray(input) && field.type === "list") return input.flatMap(item => referencesForValue(item, field.items));
    if (!isContentReferenceValue(input) && input && typeof input === "object" && field.type === "object") {
        return Object.entries(input).flatMap(([key, value]) => referencesForValue(value, field.fields[key]));
    }
    return contentReferences(input);
}

function escapeHtml(text: string) {
    return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function asText(source: SourceValue): string {
    const text = source.type === "richText" ? undefined : convertMetadataValue(source.value, "text");
    check(text !== undefined, "Metadata cannot be converted to text");
    return text;
}

function converted(field: ContentReferenceField, source: SourceValue): unknown {
    const { type, value } = source;
    if (field.type === type || field.type === "file" && mediaType(type)) return value;
    switch (field.type) {
        case "text":
            return asText(source);
        case "richText":
            return escapeHtml(asText(source));
        case "number":
        case "boolean":
        case "link": {
            const result = convertMetadataValue(value, field.type);
            check(result !== undefined, "Metadata type does not match the target field");
            return result;
        }
        case "enum":
        case "date":
        case "dateTime":
            check(type === "text" || type === "enum", "Metadata type does not match the target field");
            return value;
        default:
            throw new InvalidMetadata("Metadata type does not match the target field");
    }
}

function formatOutput(field: ContentReferenceField, value: unknown): unknown {
    if (value === undefined) return undefined;
    if (mediaType(field.type) && field.storage) {
        const { url } = value as { url: string };
        return field.storage === "url" ? url : keyFromPublicUrl(url);
    }
    if (field.type === "list") return (value as unknown[]).map(item => formatOutput(field.items, item));
    if (field.type === "object") {
        return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, formatOutput(field.fields[key], item)]));
    }
    return value;
}

async function fragment(input: string | MetadataReference, read: ReadSource): Promise<Projection> {
    if (typeof input === "string") return { value: input };
    const source = await read(input);
    return { value: asText(source), language: source.language };
}

export async function projectContentReferenceValue(
    input: unknown,
    field: ContentReferenceField,
    read: ReadSource,
    issues: Record<string, string>,
    path: string,
): Promise<Projection> {
    try {
        if (isContentReferenceValue(input)) {
            if (input.kind === "ref") {
                const source = await read(input);
                return { value: formatOutput(field, valueFor(field, converted(field, source), "output")), language: source.language };
            }
            if (input.kind === "text") {
                const parts = await Promise.all(input.parts.map(value => {
                    if (typeof value === "object" && value.kind === "message")
                        throw new InvalidMetadata("This field only accepts metadata references");
                    return fragment(value, read);
                }));
                return { value: valueFor(field, parts.map(part => part.value).join(""), "output"),
                    language: parts.find(part => part.language)?.language };
            }
            const parsed = new URL(link(input.base), "https://metadata.invalid");
            const parts = await Promise.all((input.path ?? []).map(value => fragment(value, read)));
            const query = await Promise.all(Object.entries(input.query ?? {}).map(async ([name, value]) => [name, await fragment(value, read)] as const));
            if (parts.length) {
                const encoded = parts.map(({ value }) => {
                    check(value !== "." && value !== "..", "Invalid URL path segment");
                    return encodeURIComponent(String(value));
                });
                parsed.pathname = parsed.pathname.replace(/\/$/, "") + "/" + encoded.join("/");
            }
            for (const [name, { value }] of query) parsed.searchParams.set(name, String(value));
            const result = input.base.startsWith("/") ? parsed.pathname + parsed.search + parsed.hash : parsed.href;
            return { value: valueFor(field, result, "output"), language: [...parts, ...query.map(([, value]) => value)].find(part => part.language)?.language };
        }
        if (input == null) return { value: undefined };
        if (field.type === "richText" && typeof input === "string") {
            const { slots, fields, values } = inlineContentValues(input);
            const projections = await Promise.all(Object.entries(values).map(async ([key, value]) =>
                [key, await projectContentReferenceValue(value, fields[key], read, issues, path + "." + key)] as const));
            check(projections.every(([, projected]) => projected.value !== undefined), "Rich text has an unavailable reference");
            return { value: valueFor(field, renderArticleMetadata(input, slots, {
                values: Object.fromEntries(projections.map(([key, projected]) => [key, projected.value])),
                languages: {},
            }), "output"), language: projections.find(([, projected]) => projected.language)?.[1].language };
        }
        if (field.type === "object") {
            const entries = await Promise.all(Object.entries(input).map(async ([key, value]) => {
                const child = await projectContentReferenceValue(value, field.fields[key], read, issues, path + "." + key);
                if (field.fields[key].required) check(child.value !== undefined, "Missing required object field");
                return [key, child] as const;
            }));
            return { value: Object.fromEntries(entries.filter(([, child]) => child.value !== undefined).map(([key, child]) => [key, child.value])),
                language: entries.find(([, child]) => child.language)?.[1].language };
        }
        if (field.type === "list") {
            const items = await Promise.all((input as unknown[]).map((item, index) =>
                projectContentReferenceValue(item, field.items, read, issues, path + "." + index)));
            check(items.every(item => item.value !== undefined), "Missing list item");
            return { value: items.map(item => item.value), language: items.find(item => item.language)?.language };
        }
        return { value: input };
    } catch (error) {
        if (!(error instanceof InvalidMetadata) && !(error instanceof URIError)) throw error;
        issues[path] = error instanceof URIError ? "Invalid URL fragment" : error.message;
        return { value: undefined };
    }
}
