import * as assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  ContentContractError,
  ContentEngine,
  ContentEntry,
  ContentListQuery,
  ContentListResult,
  ContentModelDefinition,
  ContentModelSelector,
  ContentPreview,
  ContentProjection,
  ContentTransaction,
  ContentWriteReceipt,
  JsonValue,
  runContentConformance,
} from "../index";

class SyntheticContentAdapter implements ContentEngine {
  readonly manifest = {
    adapterKey: "synthetic",
    adapterVersion: "0.1.0",
    database: "memory",
    supports: {
      transactions: true,
      conditionalUpdate: true,
      dynamicModels: true,
      localizedFields: true,
      fixedPreview: true,
    },
  } as const;

  private readonly models = new Map<string, ContentModelDefinition>();
  private readonly entries = new Map<string, ContentEntry>();
  private readonly snapshots = new Map<string, { id: string; entryId: string; modelVersion: number; revision: number; status: "draft" | "published"; data: Record<string, JsonValue> }>();
  private readonly receipts = new Map<string, ContentWriteReceipt>();

  async runTransaction<T>(work: (transaction: ContentTransaction) => Promise<T>): Promise<T> {
    return work({ id: randomUUID() });
  }

  async registerModel(definition: Omit<ContentModelDefinition, "status">): Promise<ContentModelDefinition> {
    const key = `${definition.modelKey}:${definition.version}`;
    if (this.models.has(key)) throw new ContentContractError("CONTENT_MODEL_CONFLICT", "model already exists");
    const model = { ...definition, status: "draft" as const };
    this.models.set(key, model);
    return model;
  }

  async publishModel(selector: ContentModelSelector): Promise<ContentModelDefinition> {
    const model = this.requireModel(selector);
    const published = { ...model, status: "published" as const };
    this.models.set(`${published.modelKey}:${published.version}`, published);
    return published;
  }

  async createEntry(modelSelector: ContentModelSelector, data: Record<string, JsonValue>, context: { commandId: string }): Promise<ContentWriteReceipt> {
    const replay = this.receipts.get(context.commandId);
    if (replay) return { ...replay, replayed: true };
    const model = this.requirePublishedModel(modelSelector);
    this.validate(model, data);
    const entryId = randomUUID();
    const snapshotId = randomUUID();
    this.entries.set(entryId, { entryId, modelKey: model.modelKey, modelVersion: model.version, revision: 1, status: "draft", currentSnapshotId: snapshotId, createdAt: "now", updatedAt: "now" });
    this.snapshots.set(snapshotId, { id: snapshotId, entryId, modelVersion: model.version, revision: 1, status: "draft", data });
    const receipt = { commandId: context.commandId, entryId, revision: 1, snapshotId, status: "draft" as const, replayed: false };
    this.receipts.set(context.commandId, receipt);
    return receipt;
  }

  async saveDraft(modelSelector: ContentModelSelector, entryId: string, data: Record<string, JsonValue>, context: { commandId: string; expectedRevision?: number }): Promise<ContentWriteReceipt> {
    const replay = this.receipts.get(context.commandId);
    if (replay) return { ...replay, replayed: true };
    const model = this.requirePublishedModel(modelSelector);
    const entry = this.requireEntry(entryId);
    if (context.expectedRevision !== entry.revision) throw new ContentContractError("CONTENT_REVISION_CONFLICT", "stale revision");
    this.validate(model, data);
    const revision = entry.revision + 1;
    const snapshotId = randomUUID();
    entry.revision = revision;
    entry.currentSnapshotId = snapshotId;
    entry.updatedAt = "now";
    this.snapshots.set(snapshotId, { id: snapshotId, entryId, modelVersion: model.version, revision, status: "draft", data });
    const receipt = { commandId: context.commandId, entryId, revision, snapshotId, status: "draft" as const, replayed: false };
    this.receipts.set(context.commandId, receipt);
    return receipt;
  }

  async publishEntry(modelSelector: ContentModelSelector, entryId: string, context: { commandId: string; expectedRevision?: number }): Promise<ContentWriteReceipt> {
    const replay = this.receipts.get(context.commandId);
    if (replay) return { ...replay, replayed: true };
    this.requirePublishedModel(modelSelector);
    const entry = this.requireEntry(entryId);
    if (context.expectedRevision !== entry.revision) throw new ContentContractError("CONTENT_REVISION_CONFLICT", "stale revision");
    const snapshot = this.snapshots.get(entry.currentSnapshotId!);
    if (!snapshot) throw new Error("snapshot is unavailable");
    snapshot.status = "published";
    entry.status = "published";
    entry.publishedSnapshotId = snapshot.id;
    const receipt = { commandId: context.commandId, entryId, revision: entry.revision, snapshotId: snapshot.id, status: "published" as const, replayed: false };
    this.receipts.set(context.commandId, receipt);
    return receipt;
  }

  async getPublished(selector: ContentModelSelector, entryId: string, locale?: string): Promise<ContentProjection | null> {
    const entry = this.entries.get(entryId);
    if (!entry?.publishedSnapshotId) return null;
    const snapshot = this.snapshots.get(entry.publishedSnapshotId);
    if (!snapshot) return null;
    const model = this.requireModel(selector);
    return { entry, model, data: this.publicData(model, snapshot.data, locale), locale };
  }

  async getPreview(selector: ContentModelSelector, entryId: string, snapshotId: string, locale?: string): Promise<ContentPreview> {
    const entry = this.requireEntry(entryId);
    const snapshot = this.snapshots.get(snapshotId);
    if (!snapshot || snapshot.entryId !== entryId) throw new ContentContractError("CONTENT_PREVIEW_GONE", "preview snapshot is gone");
    return { source: { modelKey: selector.modelKey, entryId, snapshotId, requestedLocale: locale, resolvedLocale: locale, missing: false }, dependencies: [], expiresAt: "later" };
  }

  async listPublished(query: ContentListQuery): Promise<ContentListResult> {
    const model = this.requirePublishedModel({ modelKey: query.modelKey });
    for (const filter of query.filters ?? []) {
      const field = model.fields.find((candidate) => candidate.key === filter.fieldKey);
      if (!field?.public || !field.filterable) throw new ContentContractError("CONTENT_QUERY_NOT_ALLOWED", "field is not queryable");
    }
    const items = (await Promise.all([...this.entries.values()]
      .filter((entry) => entry.modelKey === query.modelKey && entry.status === "published")
      .map((entry) => this.getPublished({ modelKey: query.modelKey }, entry.entryId, query.locale))))
      .filter((projection): projection is ContentProjection => projection !== null)
      .filter((projection) => (query.filters ?? []).every((filter) => projection.data[filter.fieldKey] === filter.equals));
    return { items, page: query.page ?? 1, pageSize: query.pageSize ?? 20, total: items.length };
  }

  private requireModel(selector: ContentModelSelector): ContentModelDefinition {
    const model = [...this.models.values()].find((candidate) => candidate.modelKey === selector.modelKey && (selector.version === undefined || candidate.version === selector.version));
    if (!model) throw new ContentContractError("CONTENT_MODEL_VERSION_CONFLICT", "model is unavailable");
    return model;
  }

  private requirePublishedModel(selector: ContentModelSelector): ContentModelDefinition {
    const model = this.requireModel(selector);
    if (model.status !== "published") throw new ContentContractError("CONTENT_MODEL_VERSION_CONFLICT", "model is not published");
    return model;
  }

  private requireEntry(entryId: string): ContentEntry {
    const entry = this.entries.get(entryId);
    if (!entry) throw new ContentContractError("CONTENT_ENTRY_NOT_FOUND", "entry is unavailable");
    return entry;
  }

  private validate(model: ContentModelDefinition, data: Record<string, JsonValue>): void {
    for (const field of model.fields) {
      if (field.required && data[field.key] === undefined) throw new ContentContractError("CONTENT_VALIDATION_FAILED", `missing ${field.key}`);
    }
    for (const key of Object.keys(data)) {
      if (!model.fields.some((field) => field.key === key)) throw new ContentContractError("CONTENT_VALIDATION_FAILED", `unknown ${key}`);
    }
  }

  private publicData(model: ContentModelDefinition, data: Record<string, JsonValue>, locale?: string): Record<string, JsonValue> {
    const result: Record<string, JsonValue> = {};
    for (const field of model.fields.filter((candidate) => candidate.public !== false)) {
      const value = data[field.key];
      if (field.localized && value && typeof value === "object" && !Array.isArray(value)) {
        const localized = value as Record<string, JsonValue>;
        result[field.key] = localized[locale ?? "en-US"] ?? localized["en-US"] ?? null;
      } else if (value !== undefined) {
        result[field.key] = value;
      }
    }
    return result;
  }
}

test("content contract conformance suite passes against synthetic adapter", async () => {
  const report = await runContentConformance({ create: async () => new SyntheticContentAdapter() });
  assert.equal(report.adapter, "synthetic");
  assert.ok(report.passed.length >= 10);
});
