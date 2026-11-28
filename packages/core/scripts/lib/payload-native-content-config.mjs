// Loaded only by the task 1.2 disposable PostgreSQL experiment.
import { randomUUID } from "node:crypto";
import { buildConfig } from "payload";
import { postgresAdapter } from "@payloadcms/db-postgres";

export const LANGUAGES = ["en-US", "zh-CN"];
export const BRAND = "native-brand";
export const ASSETS = "native-assets";
export const CATEGORIES = "native-categories";
export const ARTICLES = "native-articles";
export const TRANSLATIONS = "native-translations";

export function nativeContentConfig({ connectionString, migrationDir, migrations, optionalField = false }) {
    return buildConfig({
        secret: randomUUID(),
        admin: { disable: true },
        typescript: { autoGenerate: false },
        telemetry: false,
        localization: { locales: LANGUAGES, defaultLocale: "en-US", fallback: false },
        db: postgresAdapter({
            pool: { connectionString, max: 3, connectionTimeoutMillis: 3000, statement_timeout: 10000 },
            push: false,
            disableCreateDatabase: true,
            migrationDir,
            prodMigrations: migrations,
        }),
        globals: [{
            slug: BRAND,
            access: { read: () => true },
            fields: [
                { name: "name", type: "text", localized: true, required: true },
                { name: "description", type: "textarea", localized: true },
                { name: "logo", type: "relationship", relationTo: ASSETS, required: true },
            ],
        }],
        collections: [
            { slug: ASSETS, access: { read: () => true }, fields: [
                { name: "url", type: "text", required: true },
                { name: "internalKey", type: "text", required: true, access: { read: () => false } },
            ] },
            { slug: CATEGORIES, access: { read: () => true }, fields: [
                { name: "slug", type: "text", unique: true, required: true },
                { name: "label", type: "text", localized: true, required: true },
                { name: "editorNote", type: "text", access: { read: () => false } },
            ] },
            { slug: ARTICLES, fields: [
                { name: "key", type: "text", unique: true, required: true },
            ] },
            {
                slug: TRANSLATIONS,
                access: {
                    read: () => ({ _status: { equals: "published" } }),
                    readVersions: () => false,
                },
                versions: { drafts: true, maxPerDoc: 0 },
                indexes: [
                    { fields: ["article", "language"], unique: true },
                    { fields: ["language", "slug"], unique: true },
                    { fields: ["language", "_status", "category"] },
                ],
                fields: [
                    { name: "article", type: "relationship", relationTo: ARTICLES, required: true, index: true },
                    { name: "language", type: "select", options: LANGUAGES, required: true },
                    { name: "slug", type: "text", required: true },
                    { name: "title", type: "text", required: true },
                    { name: "body", type: "textarea", required: true },
                    { name: "seoDescription", type: "text" },
                    { name: "category", type: "relationship", relationTo: CATEGORIES, required: true, index: true },
                    { name: "cover", type: "relationship", relationTo: ASSETS, required: true, index: true },
                    { name: "editorNote", type: "text", access: { read: () => false } },
                    ...(optionalField ? [{ name: "subtitle", type: "text" }] : []),
                ],
            },
        ],
    });
}
