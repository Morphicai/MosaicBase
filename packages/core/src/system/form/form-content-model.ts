export const FORM_CONTENT_COLLECTION = "mosaic-forms";

export function nativeFormCollection() {
    return {
        slug: FORM_CONTENT_COLLECTION,
        lockDocuments: false,
        fields: [
            { name: "slug", type: "text", required: true, unique: true, maxLength: 64 },
            { name: "revision", type: "number", required: true, defaultValue: 1, min: 1 },
            { name: "draft", type: "json", required: true },
            { name: "published", type: "json" },
            { name: "publishedVersion", type: "number", required: true, defaultValue: 0, min: 0 },
            { name: "enabled", type: "checkbox", defaultValue: false },
            { name: "archived", type: "checkbox", defaultValue: false },
        ],
    };
}
