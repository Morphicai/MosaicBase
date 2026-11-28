import type { EntryValues, ImportInput, TranslationValue } from "./i18n-import";
import type { ExtensionInput } from "../content-engine/system-content-models";

/** These bodies contain arbitrary JSON dictionary keys. Keep their HTTP metatype
 * Object: class-transformer's constructor inference is unsafe for such maps.
 * I18nService validates every field and revision before any database mutation. */
export interface I18nRevisionDto { expectedRevision: number; }
export interface CreateI18nEntryDto extends ExtensionInput { namespace: string; key: string; translations: EntryValues["translations"]; remark?: string; }
export interface UpdateI18nEntryDto extends I18nRevisionDto, ExtensionInput { translations?: EntryValues["translations"]; remark?: string; }
export interface WriteI18nTranslationDto extends I18nRevisionDto { entryId: string; namespace: string; key: string; locale: string; text: TranslationValue; }
export interface PreviewI18nImportDto extends ImportInput {}
export interface ConfirmI18nImportDto extends PreviewI18nImportDto { expectedNamespaceRevision: number; previewDigest: string; previewToken: string; }
