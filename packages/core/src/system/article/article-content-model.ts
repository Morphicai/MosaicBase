export const ARTICLE_COLLECTION = "mosaic-articles";
export const CATEGORY_COLLECTION = "mosaic-categories";
export const ARTICLE_STATE_COLLECTION = "mosaic-article-state";
export const ARTICLE_RECEIPTS_COLLECTION = "mosaic-article-receipts";
export const ARTICLE_OPERATIONS_COLLECTION = "mosaic-article-operations";

export function nativeArticleCollections() {
    return [
        {
            slug: CATEGORY_COLLECTION,
            lockDocuments: false,
            fields: [
                { name: "code", type: "text", required: true, maxLength: 100, unique: true },
                { name: "name", type: "text", required: true, maxLength: 100 },
                { name: "description", type: "textarea", maxLength: 500 },
                { name: "translations", type: "json" },
                { name: "icon", type: "text", maxLength: 32 },
                { name: "config", type: "json" },
                { name: "extensions", type: "json" },
                { name: "metadataReferences", type: "json" },
                { name: "parent", type: "relationship", relationTo: CATEGORY_COLLECTION, index: true },
                { name: "sortWeight", type: "number", defaultValue: 0, required: true },
            ],
        },
        {
            slug: ARTICLE_COLLECTION,
            lockDocuments: false,
            versions: { drafts: true, maxPerDoc: 0 },
            indexes: [
                { fields: ["language", "slug"], unique: true },
                { fields: ["translationGroup", "language"], unique: true },
                { fields: ["language", "_status", "category"] },
            ],
            fields: [
                { name: "language", type: "text", required: true, maxLength: 128 },
                { name: "translationGroup", type: "text", required: true, maxLength: 36 },
                { name: "slug", type: "text", maxLength: 200 },
                { name: "category", type: "relationship", relationTo: CATEGORY_COLLECTION, required: true, index: true },
                { name: "previewCategory", type: "json" },
                { name: "promotionKey", type: "text", maxLength: 80 },
                { name: "title", type: "text", required: true, maxLength: 200 },
                { name: "summary", type: "textarea" },
                { name: "content", type: "textarea", required: true },
                { name: "coverImages", type: "json" },
                { name: "sortWeight", type: "number", defaultValue: 0, required: true },
                { name: "seoTitle", type: "text", maxLength: 200 },
                { name: "seoDescription", type: "textarea" },
                { name: "seoKeywords", type: "text", maxLength: 500 },
                { name: "extensions", type: "json" },
                { name: "metadataReferences", type: "json" },
                { name: "versionNumber", type: "number", required: true },
                { name: "editor", type: "text", required: true },
            ],
        },
        {
            slug: ARTICLE_STATE_COLLECTION,
            lockDocuments: false,
            fields: [
                { name: "article", type: "relationship", relationTo: ARTICLE_COLLECTION, required: true, unique: true },
                { name: "editRevision", type: "number", required: true },
                { name: "author", type: "text", required: true },
                { name: "currentVersionId", type: "number", required: true },
                { name: "publishedVersionId", type: "number" },
                { name: "publishedAt", type: "date" },
                { name: "scheduledAt", type: "date" },
                { name: "deletedAt", type: "date" },
                { name: "deletedBy", type: "text" },
                { name: "archived", type: "checkbox", defaultValue: false },
            ],
        },
        {
            slug: ARTICLE_RECEIPTS_COLLECTION,
            lockDocuments: false,
            indexes: [{ fields: ["actorId", "commandId"], unique: true }],
            fields: [
                { name: "actorId", type: "text", required: true, maxLength: 64 },
                { name: "commandId", type: "text", required: true, maxLength: 36 },
                { name: "fingerprint", type: "text", required: true, maxLength: 64 },
                { name: "result", type: "json", required: true },
                { name: "expiresAt", type: "date", required: true, index: true },
            ],
        },
        {
            slug: ARTICLE_OPERATIONS_COLLECTION,
            lockDocuments: false,
            fields: [
                { name: "article", type: "relationship", relationTo: ARTICLE_COLLECTION, required: true, index: true },
                { name: "operationType", type: "text", required: true },
                { name: "description", type: "text" },
                { name: "beforeData", type: "json" },
                { name: "afterData", type: "json" },
                { name: "actor", type: "text", required: true },
                { name: "status", type: "text", required: true },
                { name: "errorMessage", type: "text" },
            ],
        },
    ];
}
