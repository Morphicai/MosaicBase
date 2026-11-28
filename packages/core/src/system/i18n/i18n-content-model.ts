export const TRANSLATIONS = "mosaic-translations";
export const TRANSLATION_NAMESPACES = "mosaic-translation-namespaces";

export function nativeI18nCollections() {
    return [
        {
            slug: TRANSLATIONS,
            lockDocuments: false,
            indexes: [{ fields: ["namespace", "entryKey"], unique: true }],
            fields: [
                { name: "namespace", type: "text", required: true, maxLength: 64 },
                { name: "entryKey", type: "text", required: true, maxLength: 128 },
                { name: "translations", type: "json", required: true },
                { name: "remark", type: "text", maxLength: 255 },
                { name: "extensions", type: "json" },
                { name: "rowRevision", type: "number", required: true, defaultValue: 1 },
            ],
        },
        {
            slug: TRANSLATION_NAMESPACES,
            lockDocuments: false,
            fields: [
                { name: "namespace", type: "text", required: true, unique: true, maxLength: 64 },
                { name: "contentRevision", type: "number", required: true, defaultValue: 0 },
            ],
        },
    ];
}
