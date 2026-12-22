import { matchesScalar } from "@mosaic-base/content-engine";
export type MetadataScalar = string | number | boolean;

export interface SharedMetadataReference {
    scope: "shared";
    group: string;
    field: string;
}

export function isSharedMetadataReference(value: unknown): value is SharedMetadataReference {
    if (!value || typeof value !== "object" || Array.isArray(value)) return false;
    const ref = value as Partial<SharedMetadataReference>;
    const group = /^[a-z][a-z0-9-]{0,39}(?:\.[a-z][a-z0-9-]{0,39}){0,3}$/;
    const field = /^[a-z][a-zA-Z0-9_-]{0,63}$/;
    return Object.keys(value).length === 3 && ref.scope === "shared" &&
        typeof ref.group === "string" && group.test(ref.group) && typeof ref.field === "string" && field.test(ref.field);
}

export function matchesPresentationType(value: unknown, type: string): value is MetadataScalar {
    return (type === "text" || type === "boolean" || type === "number") && matchesScalar(value, type, 4000);
}

type SharedImage = { url: string; mimeType: string; name: string };

export function isSharedImage(value: unknown): value is SharedImage {
    if (!value || typeof value !== "object") return false;
    const { url, mimeType, name } = value as Partial<SharedImage>;
    return typeof url === "string" && /^\/api\/proxy\/file\/[A-Za-z0-9%_.~!$&'()*+,;=:@-]+$/.test(url) &&
        typeof mimeType === "string" && mimeType.startsWith("image/") && typeof name === "string";
}

type MetadataValue = { value: MetadataScalar | SharedImage; locale?: string };

export class SharedMetadataReader {
    private readonly values = new Map<string, Promise<MetadataValue | undefined>>();
    private readonly lanes = Array.from({ length: 4 }, () => Promise.resolve());

    constructor(private readonly apiUrl = process.env.MOSAIC_API_URL || "http://localhost:8084/api") {}

    read(ref: SharedMetadataReference, locale?: string): Promise<MetadataValue | undefined> {
        const query = new URLSearchParams({ field: ref.field });
        if (locale) query.set("locale", locale);
        const path = `/public/content/metadata/groups/${encodeURIComponent(ref.group)}?${query}`;
        const existing = this.values.get(path);
        if (existing) return existing;
        const lane = this.values.size % this.lanes.length;
        const pending = this.lanes[lane].then(() => this.fetchField(path, ref.field, locale));
        this.lanes[lane] = pending.then(() => undefined);
        this.values.set(path, pending);
        return pending;
    }

    private async fetchField(path: string, field: string, locale?: string): Promise<MetadataValue | undefined> {
        try {
            const response = await fetch(this.apiUrl.replace(/\/$/, "") + path, {
                cache: "no-store", redirect: "error", signal: AbortSignal.timeout(1500),
            });
            if (response.status === 400 && locale) {
                const query = new URLSearchParams({ field });
                return this.fetchField(path.split("?")[0] + "?" + query, field);
            }
            if (!response.ok) return undefined;
            const result = (await response.json()).data;
            if (result?.status !== "ready" || !Object.hasOwn(result.data ?? {}, field)) return undefined;
            const value = result.data[field];
            if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean" && !isSharedImage(value)) return undefined;
            const resolvedLocale = result.fieldLocales?.[field];
            return { value, ...(typeof resolvedLocale === "string" && { locale: resolvedLocale }) };
        } catch {
            return undefined;
        }
    }
}
