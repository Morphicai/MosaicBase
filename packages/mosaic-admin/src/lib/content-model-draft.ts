import { CONTENT_FIELD_TYPES, type ContentFieldDefinition, type ContentLabels, type ContentModelDefinition } from "./content-models-contract";

export type ContentFieldDraft = Pick<ContentFieldDefinition, "key" | "type" | "label"> & Partial<ContentFieldDefinition>;
type Menu = ContentModelDefinition["menu"];
export type ContentModelDraft = Pick<ContentModelDefinition, "kind" | "label"> & {
  modelKey?: string;
  menu?: Partial<Menu>;
  listColumns?: string[];
  fields: ContentFieldDraft[];
};

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasLabels(value: unknown): value is ContentLabels {
  return isObject(value) && Object.values(value).every(label => typeof label === "string");
}

export function readModelDraft(source: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(source);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

function isField(value: unknown): value is ContentFieldDraft {
  if (!isObject(value) || typeof value.key !== "string" || !hasLabels(value.label)) return false;
  if (!CONTENT_FIELD_TYPES.some(type => type === value.type)) return false;
  if (![value.localized, value.required, value.public, value.filterable].every(flag => flag === undefined || typeof flag === "boolean")) return false;
  if (value.maxLength !== undefined && (typeof value.maxLength !== "number" || !Number.isFinite(value.maxLength))) return false;
  return value.options === undefined || (Array.isArray(value.options) && value.options.every(option =>
    isObject(option) && typeof option.key === "string" && hasLabels(option.label)));
}

/** The form can edit this shape losslessly. Core still validates model rules on save and activation. */
export function isVisualModelDraft(value: Record<string, unknown> | null): value is ContentModelDraft & Record<string, unknown> {
  if (!value || (value.kind !== "singleton" && value.kind !== "multiple") || !hasLabels(value.label)) return false;
  if (value.modelKey !== undefined && typeof value.modelKey !== "string") return false;
  if (!Array.isArray(value.fields) || !value.fields.every(isField)) return false;
  if (value.listColumns !== undefined && (!Array.isArray(value.listColumns) || !value.listColumns.every(key => typeof key === "string"))) return false;
  if (value.menu === undefined) return true;
  return isObject(value.menu) && (value.menu.group === undefined || typeof value.menu.group === "string")
    && (value.menu.order === undefined || (typeof value.menu.order === "number" && Number.isFinite(value.menu.order)))
    && (value.menu.showInSidebar === undefined || typeof value.menu.showInSidebar === "boolean")
    && (value.menu.icon === undefined || typeof value.menu.icon === "string")
    && (value.menu.groupLabel === undefined || hasLabels(value.menu.groupLabel));
}
