export const SITE_PRESENTATION = "mosaic-site-presentation";
export const SITE_POLICY = "mosaic-site-policy";

const singletonFields = () => [
    { name: "key", type: "text", required: true, unique: true },
    { name: "installationId", type: "text", required: true },
    { name: "revision", type: "number", required: true, min: 1 },
];

export function nativeSiteCollections() {
    return [
        {
            slug: SITE_PRESENTATION,
            lockDocuments: false,
            fields: [
                ...singletonFields(),
                { name: "logoUrl", type: "text" },
                { name: "seoImageUrl", type: "text" },
                { name: "copy", type: "json", required: true },
                { name: "extensions", type: "json" },
                { name: "metadataReferences", type: "json" },
            ],
        },
        {
            slug: SITE_POLICY,
            lockDocuments: false,
            fields: [
                ...singletonFields(),
                { name: "publicUrl", type: "text", required: true },
                { name: "defaultLanguage", type: "text", required: true },
                { name: "enabledLanguages", type: "json", required: true },
                { name: "publicationMarkers", type: "json", required: true },
            ],
        },
    ];
}
