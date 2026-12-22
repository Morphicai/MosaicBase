import type { ContentBuckets, ContentFieldDefinition, ContentFieldRules } from "@mosaic-base/content-contract/browser";

/** Convert validated native field definitions without reinterpreting keys or labels. */
export function toContentField(field: ContentFieldRules): ContentFieldDefinition {
  const { type, options, ...common } = field;
  switch (type) {
    case "textarea":
      return { ...common, kind: "longText" };
    case "select":
      if (!options?.length) throw new TypeError("Missing enum options");
      return {
        ...common,
        kind: "enum",
        enumValues: options.map(option => option.key),
        enumLabels: Object.fromEntries(options.map(option => [option.key, option.label])),
      };
    case "gallery":
      return { ...common, kind: "media", mediaKind: "image", multiple: true };
    case "image":
    case "video":
    case "audio":
    case "file":
      return { ...common, kind: "media", mediaKind: type, multiple: false };
    case "text":
    case "number":
    case "boolean":
    case "date":
    case "richText":
    case "link":
      return { ...common, kind: type };
    default:
      throw new TypeError("Unsupported native field type");
  }
}

export function allowsEnumFilter(field: ContentFieldDefinition): boolean {
  return field.kind === "enum" && field.public === true && !field.localized && !field.multiple;
}

export function publicFields<T extends Pick<ContentFieldRules, "public">>(fields: readonly T[]): T[] {
  return fields.filter(field => field.public === true);
}

/** Resolve presence before reference lookup. An unavailable reference must not expose a fallback. */
export function readField<T>(
  field: Pick<ContentFieldRules, "key" | "localized">,
  values: ContentBuckets<T>,
  locale?: string,
  fallback?: string,
): { value: NonNullable<T>; language?: string } | null {
  const { key } = field;
  if (!field.localized) {
    const value = Object.hasOwn(values.shared, key) ? values.shared[key] : null;
    return value == null ? null : { value };
  }
  for (const language of [locale, fallback]) {
    if (!language || !Object.hasOwn(values.localized, language)) continue;
    const bucket = values.localized[language];
    if (bucket && Object.hasOwn(bucket, key)) {
      const value = bucket[key];
      return value == null ? null : { value, language };
    }
  }
  return null;
}

export function matchesScalar(value: unknown, type: string, maxLength = Infinity): value is string | number | boolean {
  switch (type) {
    case "text":
    case "textarea":
      return typeof value === "string" && value.length <= maxLength;
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    default:
      return false;
  }
}

export function fieldChange(current: ContentFieldRules, next?: ContentFieldRules) {
  if (!next) return "removed";
  if (current.type !== next.type) return "type";
  if (current.localized !== next.localized) return "localized";
  if (!current.required && next.required) return "required";
  if (!current.public && next.public) return "exposed";
  return null;
}

export function addedRequiredField<T extends ContentFieldRules>(current: readonly T[], next: readonly T[]) {
  const keys = new Set(current.map(field => field.key));
  return next.find(field => field.required && !keys.has(field.key));
}
