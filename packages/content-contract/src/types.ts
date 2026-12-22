export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

export type ContentModelKind = "collection" | "singleton";
export type ContentFieldKind =
  | "text"
  | "link"
  | "longText"
  | "richText"
  | "number"
  | "boolean"
  | "date"
  | "enum"
  | "media"
  | "relation"
  | "object";
export type ContentEntryStatus = "draft" | "published" | "archived";

export interface ContentFieldDefinition {
  key: string;
  kind: ContentFieldKind;
  required?: boolean;
  localized?: boolean;
  public?: boolean;
  filterable?: boolean;
  multiple?: boolean;
  label?: string | Record<string, string>;
  maxLength?: number;
  mediaKind?: "image" | "video" | "audio" | "file";
  enumLabels?: Record<string, Record<string, string>>;
  enumValues?: string[];
  relation?: { modelKey: string; many?: boolean; required?: boolean };
  fields?: ContentFieldDefinition[];
}

export interface ContentModelDefinition {
  modelKey: string;
  version: number;
  kind: ContentModelKind;
  status: "draft" | "published";
  fields: ContentFieldDefinition[];
}

export interface ContentModelSelector {
  modelKey: string;
  version?: number;
}

export interface ContentRelationReference {
  modelKey: string;
  entryId: string;
  fieldKey: string;
  required: boolean;
}

export interface ContentSnapshot {
  snapshotId: string;
  entryId: string;
  modelKey: string;
  modelVersion: number;
  revision: number;
  status: ContentEntryStatus;
  data: Record<string, JsonValue>;
  locale?: string;
  relations: ContentRelationReference[];
  createdAt: string;
}

export interface ContentEntry {
  entryId: string;
  modelKey: string;
  modelVersion: number;
  revision: number;
  status: ContentEntryStatus;
  publishedSnapshotId?: string;
  currentSnapshotId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ContentCommandContext {
  commandId: string;
  actorId: string;
  expectedRevision?: number;
  modelVersion?: number;
  locale?: string;
}

export interface ContentWriteReceipt {
  commandId: string;
  entryId: string;
  revision: number;
  snapshotId?: string;
  status: ContentEntryStatus;
  replayed: boolean;
}

export interface ContentReferenceSnapshot {
  modelKey: string;
  entryId: string;
  snapshotId: string;
  requestedLocale?: string;
  resolvedLocale?: string;
  missing: boolean;
}

export interface ContentPreview {
  source: ContentReferenceSnapshot;
  dependencies: ContentReferenceSnapshot[];
  expiresAt: string;
}

export interface ContentProjection {
  entry: ContentEntry;
  model: ContentModelDefinition;
  data: Record<string, JsonValue>;
  locale?: string;
  fallbackFrom?: string;
}

export interface ContentFilter {
  fieldKey: string;
  equals: JsonPrimitive;
}

export interface ContentListQuery {
  modelKey: string;
  locale?: string;
  page?: number;
  pageSize?: number;
  filters?: ContentFilter[];
  sort?: { fieldKey: string; direction: "asc" | "desc" };
}

export interface ContentListResult {
  items: ContentProjection[];
  page: number;
  pageSize: number;
  total: number;
}

export interface ContentAdapterManifest {
  adapterKey: "payload" | "typeorm" | string;
  adapterVersion: string;
  database: "postgresql" | "sqlite" | "mysql" | string;
  supports: {
    transactions: boolean;
    conditionalUpdate: boolean;
    dynamicModels: boolean;
    localizedFields: boolean;
    fixedPreview: boolean;
  };
}

export interface ContentTransaction {
  readonly id: string;
}

export interface ContentEngine {
  readonly manifest: ContentAdapterManifest;
  runTransaction<T>(work: (transaction: ContentTransaction) => Promise<T>): Promise<T>;
  registerModel(
    definition: Omit<ContentModelDefinition, "status">,
    context: ContentCommandContext,
  ): Promise<ContentModelDefinition>;
  publishModel(model: ContentModelSelector, context: ContentCommandContext): Promise<ContentModelDefinition>;
  createEntry(
    model: ContentModelSelector,
    data: Record<string, JsonValue>,
    context: ContentCommandContext,
  ): Promise<ContentWriteReceipt>;
  saveDraft(
    model: ContentModelSelector,
    entryId: string,
    data: Record<string, JsonValue>,
    context: ContentCommandContext,
  ): Promise<ContentWriteReceipt>;
  publishEntry(
    model: ContentModelSelector,
    entryId: string,
    context: ContentCommandContext,
  ): Promise<ContentWriteReceipt>;
  getPublished(model: ContentModelSelector, entryId: string, locale?: string): Promise<ContentProjection | null>;
  getPreview(model: ContentModelSelector, entryId: string, snapshotId: string, locale?: string): Promise<ContentPreview>;
  listPublished(query: ContentListQuery): Promise<ContentListResult>;
}

/** Common subset of persisted CMS and Commerce fields. Keys are opaque on read. */
export interface ContentFieldRules {
  key: string;
  type: "text" | "textarea" | "richText" | "gallery" | "link" | "number" | "boolean" | "date" | "select" | "image" | "video" | "audio" | "file";
  label?: string | Record<string, string>;
  options?: readonly { key: string; label: Record<string, string> }[];
  maxLength?: number;
  filterable?: boolean;
  localized: boolean;
  required: boolean;
  public: boolean;
}

export interface ContentBuckets<T> {
  shared: Readonly<Record<string, T>>;
  localized: Readonly<Record<string, Readonly<Record<string, T>>>>;
}
