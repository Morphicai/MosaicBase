import { isTranslationReference, type ContentReferenceField, type ContentReferenceValue, type MetadataReference, type TranslationReference } from "@mosaic-base/site-contract";

export type EditableContentText = string | ContentReferenceValue;
export type MetadataReferences = Record<string, ContentReferenceValue>;
export type ReferenceTarget = {
  path: string;
  field: ContentReferenceField;
  locale?: string;
  languages?: string[];
  appKey?: string;
  modelKey?: string;
  translations?: boolean;
};

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const literalOrReference = (value: unknown): value is string | MetadataReference => typeof value === "string" || isMetadataReference(value);

export function isMetadataReference(value: unknown): value is MetadataReference {
  return object(value) && value.kind === "ref" && typeof value.scope === "string" && typeof value.group === "string" &&
    typeof value.field === "string" && (value.language === undefined || typeof value.language === "string");
}

export function referenceLabel(reference: MetadataReference | TranslationReference) {
  if (reference.kind === "message") return `${reference.namespace} · ${reference.key}`;
  const { scope, group, field, language } = reference;
  return [scope === "shared" ? "" : scope, group, field, language].filter(Boolean).join(" · ");
}

export function referenceSummary(value: unknown): string {
  if (typeof value === "string") return value;
  if (!isContentReference(value)) return "";
  if (value.kind === "ref") return referenceLabel(value);
  if (value.kind === "text") return value.parts.map(part => typeof part === "string" ? part : `‹${referenceLabel(part)}›`).join("");
  return value.base;
}

export function isContentReference(value: unknown): value is ContentReferenceValue {
  if (!object(value)) return false;
  switch (value.kind) {
    case "ref": return isMetadataReference(value);
    case "text": return Array.isArray(value.parts) && value.parts.every(part => literalOrReference(part) || isTranslationReference(part));
    case "url": return typeof value.base === "string" &&
      (value.path === undefined || (Array.isArray(value.path) && value.path.every(literalOrReference))) &&
      (value.query === undefined || (object(value.query) && Object.values(value.query).every(literalOrReference)));
    default: return false;
  }
}

export const isEditableContentText = (value: unknown): value is EditableContentText => typeof value === "string" || isContentReference(value);

export function readMetadataReferences(input: unknown): MetadataReferences | undefined {
  if (input === undefined) return undefined;
  if (!object(input) || !Object.values(input).every(isContentReference)) throw new Error("Invalid metadata references");
  return input as MetadataReferences;
}

export function changeMetadataReference(current: MetadataReferences | undefined, path: string, value?: ContentReferenceValue): MetadataReferences {
  const next = { ...current };
  if (value === undefined) delete next[path];
  else next[path] = value;
  return next;
}

export const sameEditorValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

export const METADATA_DRAG_TYPE = "application/x-mosaic-metadata";

export function writeMetadataDrag(transfer: DataTransfer, reference: MetadataReference, image: boolean) {
  transfer.setData(METADATA_DRAG_TYPE, JSON.stringify({ reference, image }));
  transfer.effectAllowed = "copy";
}
