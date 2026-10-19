import type { ImportInput } from "./i18n-import";

/** These bodies contain arbitrary JSON dictionary keys. Keep their HTTP metatype
 * Object: class-transformer's constructor inference is unsafe for such maps.
 * I18nService validates every field and revision before any database mutation. */
export interface I18nRevisionDto { expectedRevision: number; }
export interface CreateI18nEntryDto { namespace: string; key: string; translations: Record<string, string>; remark?: string; }
export interface UpdateI18nEntryDto extends I18nRevisionDto { translations?: Record<string, string>; remark?: string; }
export interface WriteI18nTranslationDto extends I18nRevisionDto { entryId: string; namespace: string; key: string; locale: string; text: string; }
export interface PreviewI18nImportDto extends ImportInput {}
export interface ConfirmI18nImportDto extends PreviewI18nImportDto { expectedNamespaceRevision: number; previewDigest: string; previewToken: string; }
