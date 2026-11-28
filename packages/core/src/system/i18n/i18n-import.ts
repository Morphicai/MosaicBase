import { BadRequestException } from "@nestjs/common";
import { isDeepStrictEqual } from "node:util";
import { canonicalLanguageTag, isContentReferenceValue, type ContentReferenceValue } from "@mosaic-base/site-contract";
import { normalizeContentReferenceValue } from "../metadata/content-reference-values";
import { InvalidMetadata } from "../metadata/metadata-values";
import type { I18nEntryEntity } from "./entities/i18n-entry.entity";

export const I18N_NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/;
export const I18N_KEY = /^[a-zA-Z][a-zA-Z0-9._-]{0,127}$/;
export const I18N_IMPORT_BYTES = 1024 * 1024;
export type ImportMode = "merge" | "replace";
export type TranslationValue = string | Extract<ContentReferenceValue, { kind: "ref" | "text" }>;
export const TRANSLATION_REFERENCE_FIELD = { type: "text", required: true } as const;
export interface EntryValues { translations: Record<string, TranslationValue>; remark: string | null; }
export interface ImportInput { namespace: string; entries: Record<string, { translations: EntryValues["translations"]; remark?: string }>; mode: ImportMode; }
export interface ImportDifference {
    key: string; kind: "created" | "updated";
    locales: { locale: string; before: TranslationValue | null; after: TranslationValue | null; kind: "added" | "changed" | "removed" }[];
    remark?: { before: string | null; after: string | null };
}

export function hasTranslation(value: TranslationValue | undefined): boolean {
    return typeof value === "string" ? Boolean(value.trim()) : value !== undefined;
}

export function normalizeTranslation(value: unknown): TranslationValue {
    if (typeof value === "string") return value;
    try {
        const normalized = normalizeContentReferenceValue(value, TRANSLATION_REFERENCE_FIELD);
        if (isContentReferenceValue(normalized) && (normalized.kind === "ref" || normalized.kind === "text")) return normalized;
    } catch (error) {
        if (!(error instanceof InvalidMetadata)) throw error;
    }
    throw new BadRequestException("I18N_TRANSLATIONS_INVALID");
}

export function normalizeEntry(namespace: string, key: string, translations: unknown, remark: unknown): EntryValues {
    if (typeof namespace !== "string" || !I18N_NAMESPACE.test(namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
    if (typeof key !== "string" || !I18N_KEY.test(key)) throw new BadRequestException("I18N_KEY_INVALID");
    if (!translations || typeof translations !== "object" || Array.isArray(translations)) throw new BadRequestException("I18N_TRANSLATIONS_INVALID");
    const values = new Map<string, TranslationValue>();
    for (const [input, value] of Object.entries(translations)) {
        const locale = canonicalLanguageTag(input);
        if (!locale || values.has(locale)) throw new BadRequestException("I18N_TRANSLATIONS_INVALID");
        values.set(locale, normalizeTranslation(value));
    }
    if (remark !== undefined && remark !== null && (typeof remark !== "string" || remark.length > 255)) throw new BadRequestException("I18N_REMARK_INVALID");
    const sorted = [...values].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    return { translations: Object.fromEntries(sorted), remark: remark === undefined || remark === null || remark === "" ? null : remark as string };
}
export function normalizeImport(input: ImportInput): ImportInput {
    if (!input || typeof input.namespace !== "string" || !I18N_NAMESPACE.test(input.namespace)) throw new BadRequestException("I18N_NAMESPACE_INVALID");
    if (!["merge", "replace"].includes(input.mode)) throw new BadRequestException("I18N_IMPORT_MODE_INVALID");
    if (!input.entries || typeof input.entries !== "object" || Array.isArray(input.entries) || Object.keys(input.entries).length > 5000) throw new BadRequestException("I18N_IMPORT_ENTRIES_INVALID");
    const entries = Object.fromEntries(Object.entries(input.entries).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) || Object.keys(entry).some(field => !["translations", "remark"].includes(field))) throw new BadRequestException("I18N_IMPORT_ENTRY_INVALID");
        const data = normalizeEntry(input.namespace, key, entry.translations, entry.remark);
        return [key, { translations: data.translations, remark: data.remark ?? "" }];
    }));
    const normalized = { namespace: input.namespace, mode: input.mode, entries };
    if (Buffer.byteLength(JSON.stringify(normalized), "utf8") > I18N_IMPORT_BYTES) throw new BadRequestException("I18N_IMPORT_TOO_LARGE");
    return normalized;
}

/** One pure calculation for both preview and confirmation; no DB or signed input. */
export function calculateImport(input: ImportInput, rows: I18nEntryEntity[]) {
    const existing = new Map(rows.map(row => [row.key, row]));
    const writes: { id?: string; key: string; rowRevision?: number; values: EntryValues }[] = [];
    const changes: ImportDifference[] = [];
    let created = 0, updated = 0, skipped = 0, differenceBytes = 0;
    for (const [key, entry] of Object.entries(input.entries)) {
        const row = existing.get(key), before = row ? normalizeEntry(input.namespace, key, row.translations, row.remark) : { translations: {}, remark: null };
        const supplied = normalizeEntry(input.namespace, key, entry.translations, entry.remark);
        let after = supplied;
        if (row && input.mode === "merge") {
            const translations = { ...before.translations };
            for (const [locale, text] of Object.entries(supplied.translations)) {
                if (!hasTranslation(translations[locale]) && hasTranslation(text)) translations[locale] = text;
            }
            after = normalizeEntry(input.namespace, key, translations, before.remark || supplied.remark);
        }
        const locales: ImportDifference["locales"] = [];
        for (const locale of [...new Set([...Object.keys(before.translations), ...Object.keys(after.translations)])].sort()) {
            const old = Object.prototype.hasOwnProperty.call(before.translations, locale) ? before.translations[locale] : null;
            const next = Object.prototype.hasOwnProperty.call(after.translations, locale) ? after.translations[locale] : null;
            if (!isDeepStrictEqual(old, next)) locales.push({ locale, before: old, after: next, kind: old === null ? "added" : next === null ? "removed" : "changed" });
        }
        const remark = before.remark !== after.remark ? { before: before.remark, after: after.remark } : undefined;
        if (row && !locales.length && !remark) { skipped++; continue; }
        const kind = row ? "updated" : "created";
        if (row) updated++; else created++;
        writes.push({ id: row?.id, key, rowRevision: row?.rowRevision, values: after });
        const change: ImportDifference = { key, kind, locales, ...(remark ? { remark } : {}) };
        differenceBytes += Buffer.byteLength(JSON.stringify(change), "utf8");
        if (differenceBytes > 2 * I18N_IMPORT_BYTES) throw new BadRequestException("I18N_IMPORT_PREVIEW_TOO_LARGE");
        changes.push(change);
    }
    return { created, updated, skipped, changes, writes };
}
