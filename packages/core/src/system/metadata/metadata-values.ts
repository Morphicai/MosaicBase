import { ContentReferenceField, safeSiteUrl } from "@mosaic-base/site-contract";
import { articleMediaUrls, cleanArticleHtml } from "../article/utils/content-safety";
import { keyFromPublicUrl, publicFileUrl } from "../oss/file-key";

export const METADATA_KEY = /^[a-z][a-z0-9-]{0,39}(?:\.[a-z][a-z0-9-]{0,39}){0,3}$/;
const FIELD_KEY = /^[a-z][a-zA-Z0-9_-]{0,63}$/;
const TYPES = ["text", "number", "boolean", "date", "dateTime", "enum", "link", "image", "video", "audio", "file", "richText", "object", "list"] as const;
export type ValueType = typeof TYPES[number];
export type MetadataScope = "shared" | `app:${string}`;
export type { ContentReferenceField } from "@mosaic-base/site-contract";
export type ValueSchema = ContentReferenceField;
type Field = ValueSchema & { localized?: boolean; public?: boolean };
export type MetadataGroup = { title: string; public: boolean; fields: Record<string, Field>;
    shared: Record<string, unknown>; localized: Record<string, Record<string, unknown>> };
export type MediaValue = { url: string; mimeType: string; name: string };
export type MetadataProjection = { values: Record<string, unknown>; languages: Record<string, string> };
export type Dependency = { address: string; version: number; fields: string[]; languages: string[] };

export class InvalidMetadata extends Error {}

export function check(condition: unknown, message: string): asserts condition {
    if (!condition) throw new InvalidMetadata(message);
}

export function map(input: unknown, allowed?: string[]): Record<string, unknown> {
    check(input && typeof input === "object" && !Array.isArray(input), "Expected an object");
    const result = input as Record<string, unknown>;
    if (allowed) check(Object.keys(result).every(key => allowed.includes(key)), "Unknown field");
    return result;
}

export function scopeOf(input: unknown): MetadataScope {
    check(input === "shared" || (typeof input === "string" && /^app:[a-z][a-z0-9-]{0,49}$/.test(input)), "Invalid metadata scope");
    return input as MetadataScope;
}

export function keyOf(input: unknown): string {
    check(typeof input === "string" && METADATA_KEY.test(input), "Invalid metadata key");
    return input;
}

function fields<T>(input: unknown, parse: (value: unknown) => T): Record<string, T> {
    const entries = Object.entries(map(input));
    check(entries.length <= 64, "Too many fields");
    return Object.fromEntries(entries.map(([key, value]) => {
        check(FIELD_KEY.test(key) && key !== "constructor" && key !== "prototype", "Invalid field key: " + key);
        return [key, at(key, () => parse(value))];
    }));
}

function at<T>(path: string, work: () => T): T {
    try { return work(); } catch (error) {
        if (!(error instanceof InvalidMetadata)) throw error;
        throw new InvalidMetadata(path + ": " + error.message);
    }
}

function optionalBoolean(value: unknown) {
    check(value === undefined || typeof value === "boolean", "Expected a boolean");
    return value as boolean | undefined;
}

function titleOf(value: unknown) {
    check(typeof value === "string" && value.trim() && value.length <= 200, "Expected a title");
    return value.trim();
}

function schema(value: unknown, depth = 0, source = false, consumer = false): Field {
    check(depth <= 4, "Type structure is too deeply nested");
    const field = map(value, ["type", "required", "min", "max", "options", "fields", "items", "origins", "allowRelative",
        ...(source ? ["localized", "public"] : []), ...(consumer ? ["maxLength", "maxItems", "storage", "httpsOnly"] : [])]);
    check(TYPES.includes(field.type as ValueType), "Unknown value type");
    const type = field.type as ValueType;
    const { min, max, options } = field;
    check((min === undefined || (type === "number" && typeof min === "number" && Number.isFinite(min))) &&
        (max === undefined || (type === "number" && typeof max === "number" && Number.isFinite(max))) &&
        (min === undefined || max === undefined || Number(min) <= Number(max)), "Invalid numeric bounds");
    check(type === "enum" ? Array.isArray(options) && options.length > 0 && options.length <= 100 &&
        options.every(option => typeof option === "string" && option.trim() && option.length <= 160) :
        options === undefined, "Invalid enum options");
    check(type === "object" || field.fields === undefined, "Only objects declare fields");
    check(type === "list" || field.items === undefined, "Only lists declare an item type");
    const origins = field.origins;
    check(origins === undefined || type === "link" && Array.isArray(origins) && origins.length <= 32 &&
        origins.every(origin => {
            if (typeof origin !== "string") return false;
            try { return /^https?:\/\//.test(origin) && new URL(origin).origin === origin; }
            catch { return false; }
        }), "Invalid allowed origins");
    check(type === "link" || field.allowRelative === undefined, "Only links declare an address policy");
    const maxLength = field.maxLength as number | undefined;
    check(maxLength === undefined || (Number.isSafeInteger(maxLength) && maxLength > 0 && maxLength <= 1024 * 1024),
        "Invalid length limit");
    const maxItems = field.maxItems as number | undefined;
    check(maxItems === undefined || type === "list" && Number.isSafeInteger(maxItems) && maxItems > 0 && maxItems <= 200,
        "Invalid list size");
    const storage = field.storage as ContentReferenceField["storage"];
    check(storage === undefined || mediaType(type) && (storage === "key" || storage === "url"), "Invalid media output");
    check(type === "link" || field.httpsOnly === undefined, "Only links declare an address policy");
    return { type, required: optionalBoolean(field.required), min: min as number | undefined, max: max as number | undefined,
        options: options as string[] | undefined, localized: optionalBoolean(field.localized), public: optionalBoolean(field.public),
        origins: origins as string[] | undefined, allowRelative: optionalBoolean(field.allowRelative),
        ...(consumer && { maxLength, maxItems, storage, httpsOnly: optionalBoolean(field.httpsOnly) }),
        ...(type === "object" && { fields: fields(field.fields, item => schema(item, depth + 1, false, consumer)) }),
        ...(type === "list" && { items: schema(field.items, depth + 1, false, consumer) }) };
}

export const contentReferenceFieldOf = (value: unknown): ContentReferenceField => schema(value, 0, false, true);

export const mediaType = (type: ValueType): boolean => ["image", "video", "audio", "file"].includes(type);

export function link(value: unknown): string {
    check(typeof value === "string" && value.trim().length <= 2048, "Expected a valid link");
    try {
        const text = value.trim();
        check(text.length > 0 && !/[\\\x00-\x1f\x7f]/.test(text), "Expected a valid link");
        const safe = safeSiteUrl(text, "metadata");
        check(safe.startsWith("/") && !safe.startsWith("//") || /^https?:\/\//i.test(safe), "Expected a web or site-relative link");
        const url = new URL(safe, "https://metadata.invalid");
        check(!url.username && !url.password, "Invalid URL credentials");
        return safe;
    } catch {
        throw new InvalidMetadata("Expected an allowed web or site-relative URL");
    }
}

export function valueFor(target: ValueSchema, value: unknown, mediaMode: "source" | "output") : unknown {
    if (value === undefined || value === null) {
        check(!target.required, "Required value is missing");
        return undefined;
    }
    switch (target.type) {
        case "text":
        case "richText":
            check(typeof value === "string" && value.length <= (target.maxLength ?? (target.type === "richText" ? 65536 : 8192)), "Expected text");
            check(!target.required || value.trim(), "Required text is empty");
            return target.type === "richText" ? cleanArticleHtml(value) : value;
        case "link": {
            const url = link(value);
            check(target.maxLength === undefined || url.length <= target.maxLength, "Link exceeds the target length limit");
            check(url.startsWith("/") ? target.allowRelative !== false : !target.origins || target.origins.includes(new URL(url).origin),
                "Link violates the target address policy");
            check(!target.httpsOnly || url.startsWith("/") || /^https:\/\//i.test(url), "Expected an HTTPS link");
            return url;
        }
        case "number":
            check(typeof value === "number" && Number.isFinite(value), "Expected a finite number");
            check((target.min === undefined || value >= target.min) && (target.max === undefined || value <= target.max), "Number outside target range");
            return value;
        case "boolean":
            check(typeof value === "boolean", "Expected a boolean");
            return value;
        case "enum":
            check(typeof value === "string" && target.options.includes(value), "Unknown enum option");
            return value;
        case "date":
        case "dateTime": {
            const pattern = target.type === "date" ? /^\d{4}-\d{2}-\d{2}$/ : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;
            check(typeof value === "string" && pattern.test(value) && Number.isFinite(Date.parse(value)), "Expected an ISO date or date-time with zone");
            const day = value.slice(0, 10);
            check(Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day, "Invalid calendar date");
            return value;
        }
        case "list":
            check(Array.isArray(value) && value.length <= (target.maxItems ?? 200), "Expected a list of an allowed size");
            return value.map((item, index) => at(String(index), () => valueFor({ ...target.items, required: true }, item, mediaMode)));
        case "object": {
            const object = map(value, Object.keys(target.fields));
            return Object.fromEntries(Object.entries(target.fields).flatMap(([name, definition]) => {
                const parsed = at(name, () => valueFor(definition, Object.hasOwn(object, name) ? object[name] : undefined, mediaMode));
                return parsed === undefined ? [] : [[name, parsed]];
            }));
        }
        default: {
            if (mediaMode === "source") {
                const key = typeof value === "string" ? keyFromPublicUrl(value) : null;
                check(key, "Select a file from the media library");
                return publicFileUrl(key);
            }
            const asset = map(value, ["url", "mimeType", "name"]);
            check(typeof asset.url === "string" && keyFromPublicUrl(asset.url) && typeof asset.mimeType === "string" &&
                typeof asset.name === "string" && (target.type === "file" || asset.mimeType.startsWith(target.type + "/")), "Incompatible media type");
            return asset;
        }
    }
}

function groupValues(definition: Record<string, Field>, input: unknown, localized: boolean, enforce: boolean) {
    const allowed = Object.keys(definition).filter(key => !!definition[key].localized === localized);
    const data = map(input, allowed);
    return Object.fromEntries(allowed.flatMap(key => {
        const field = definition[key];
        const required = enforce && field.required;
        const result = at(key, () => valueFor({ ...field, required }, Object.hasOwn(data, key) ? data[key] : undefined, "source"));
        return result === undefined ? [] : [[key, result]];
    }));
}

export function groupOf(input: unknown, enabled: string[], defaultLanguage: string, publish = false): MetadataGroup {
    const value = map(input, ["title", "public", "fields", "shared", "localized"]);
    const definition = fields(value.fields, item => schema(item, 0, true));
    const translations = map(value.localized ?? {}, enabled);
    const localized = Object.fromEntries(Object.entries(translations).map(([language, values]) =>
        [language, at(language, () => groupValues(definition, values, true, publish && language === defaultLanguage))]));
    if (publish && !Object.hasOwn(translations, defaultLanguage)) groupValues(definition, {}, true, true);
    return { title: titleOf(value.title), public: optionalBoolean(value.public) ?? false, fields: definition,
        shared: groupValues(definition, value.shared ?? {}, false, publish), localized };
}

export function retainMetadataValues(previous: MetadataGroup["fields"], next: MetadataGroup["fields"], bucket: Record<string, unknown>) {
    function copy(oldField: Field, field: Field, value: unknown): unknown {
        if (!oldField || !field || oldField.type !== field.type || !!oldField.localized !== !!field.localized) return undefined;
        if (value == null) return undefined;
        if (field.type === "object") value = retainMetadataValues(oldField.fields, field.fields, map(value));
        if (field.type === "list") value = (value as unknown[]).map(item => copy(oldField.items, field.items, item)).filter(item => item !== undefined);
        try { return valueFor({ ...field, required: false }, value, "source"); }
        catch (error) {
            if (!(error instanceof InvalidMetadata)) throw error;
            return undefined;
        }
    }
    return Object.fromEntries(Object.entries(bucket).flatMap(([name, value]) => {
        if (!Object.hasOwn(previous, name) || !Object.hasOwn(next, name)) return [];
        const retained = copy(previous[name], next[name], value);
        return retained === undefined ? [] : [[name, retained]];
    }));
}

export async function projectValue(target: ValueSchema, source: unknown, getMedia: (url: string) => Promise<MediaValue | null>): Promise<unknown> {
    if (source === undefined || source === null) return undefined;
    if (mediaType(target.type)) {
        const asset = await getMedia(String(source));
        check(asset, "Required media is unavailable");
        return valueFor(target, asset, "output");
    }
    if (target.type === "object") return Object.fromEntries(await Promise.all(Object.entries(map(source)).map(async ([key, value]) =>
        [key, await projectValue(target.fields[key], value, getMedia)])));
    if (target.type === "list") return Promise.all((source as unknown[]).map(value => projectValue(target.items, value, getMedia)));
    return source;
}

export function mediaOf(target: ValueSchema, value: unknown): string[] {
    if (value === undefined || value === null) return [];
    if (mediaType(target.type)) return [String(value)];
    if (target.type === "richText") return articleMediaUrls(String(value), []);
    if (target.type === "object") return Object.entries(map(value)).flatMap(([key, entry]) => mediaOf(target.fields[key], entry));
    if (target.type === "list") return (value as unknown[]).flatMap(entry => mediaOf(target.items, entry));
    return [];
}

