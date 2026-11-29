/** Authoring values are stored with their consumer and are never public DTO values. */
export type MetadataReference = {
    kind: "ref";
    scope: "shared" | `app:${string}`;
    group: string;
    field: string;
    language?: string;
};

export type TranslationReference = {
    kind: "message";
    namespace: string;
    key: string;
    fallback: { text: string; locale: string };
    parameters?: Record<string, string | MetadataReference>;
};

export type TextReferencePart = string | MetadataReference | TranslationReference;

export type MetadataTextValue = {
    kind: "text";
    parts: TextReferencePart[];
};

export type MetadataUrlValue = {
    kind: "url";
    base: string;
    path?: (string | MetadataReference)[];
    query?: Record<string, string | MetadataReference>;
};

export type ContentReferenceValue = MetadataReference | MetadataTextValue | MetadataUrlValue;

export type ContentReferenceField = {
    type: "text" | "number" | "boolean" | "date" | "dateTime" | "enum" | "link" |
        "image" | "video" | "audio" | "file" | "richText" | "object" | "list";
    required?: boolean;
    min?: number;
    max?: number;
    maxLength?: number;
    maxItems?: number;
    options?: string[];
    fields?: Record<string, ContentReferenceField>;
    items?: ContentReferenceField;
    origins?: string[];
    allowRelative?: boolean;
    httpsOnly?: boolean;
    storage?: "key" | "url";
};

export function isContentReferenceValue(value: unknown): value is ContentReferenceValue {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    const { kind } = value as Record<string, unknown>;
    return kind === "ref" || kind === "text" || kind === "url";
}
