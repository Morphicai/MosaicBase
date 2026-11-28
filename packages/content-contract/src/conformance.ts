import * as assert from "node:assert/strict";
import type {
  ContentEngine,
  ContentModelDefinition,
  ContentProjection,
  ContentWriteReceipt,
  JsonValue,
} from "./types";
import { ContentContractError } from "./errors";

export interface ContentConformanceFactory {
  create(): Promise<ContentEngine>;
}

export interface ContentConformanceReport {
  adapter: string;
  passed: string[];
}

const model = (): Omit<ContentModelDefinition, "status"> => ({
  modelKey: "conformance.case",
  version: 1,
  kind: "collection",
  fields: [
    { key: "title", kind: "text", required: true, localized: true, public: true, filterable: true },
    { key: "rank", kind: "number", public: true, filterable: true },
    { key: "related", kind: "relation", public: true, relation: { modelKey: "conformance.target" } },
    { key: "internalNote", kind: "longText", public: false },
  ],
});

const command = (commandId: string, expectedRevision?: number) => ({
  commandId,
  actorId: "conformance-user",
  expectedRevision,
});

function expectCode(error: unknown, code: string): void {
  assert.ok(error instanceof ContentContractError, `expected ContentContractError, got ${String(error)}`);
  assert.equal((error as ContentContractError).code, code);
}

function pickPublished(projection: ContentProjection | null): ContentProjection {
  if (!projection) throw new Error("expected a published projection");
  return projection;
}

export async function runContentConformance(factory: ContentConformanceFactory): Promise<ContentConformanceReport> {
  const engine = await factory.create();
  const passed: string[] = [];

  const relatedModel = await engine.registerModel({
    modelKey: "conformance.target",
    version: 1,
    kind: "collection",
    fields: [{ key: "title", kind: "text", required: true, public: true }],
  }, command("related-model-create"));
  await engine.publishModel({ modelKey: relatedModel.modelKey, version: relatedModel.version }, command("related-model-publish"));
  const related = await engine.createEntry({ modelKey: relatedModel.modelKey, version: relatedModel.version }, { title: "Related" }, command("related-entry-create"));
  passed.push("typed relation definition");

  const registered = await engine.registerModel(model(), command("model-create"));
  assert.equal(registered.status, "draft");
  passed.push("model registration");

  const publishedModel = await engine.publishModel({ modelKey: registered.modelKey, version: registered.version }, command("model-publish"));
  assert.equal(publishedModel.status, "published");
  passed.push("model publication");

  const created = await engine.createEntry(
    { modelKey: registered.modelKey, version: registered.version },
    { title: { "en-US": "Contract case", "zh-CN": "契约案例" }, rank: 1, related: { modelKey: relatedModel.modelKey, entryId: related.entryId }, internalNote: "private" },
    command("entry-create"),
  );
  assert.equal(created.replayed, false);
  passed.push("entry and localized fields");

  const replay = await engine.createEntry(
    { modelKey: registered.modelKey, version: registered.version },
    { title: { "en-US": "Contract case", "zh-CN": "契约案例" }, rank: 1, related: { modelKey: relatedModel.modelKey, entryId: related.entryId }, internalNote: "private" },
    command("entry-create"),
  );
  assert.equal(replay.replayed, true);
  assert.equal(replay.entryId, created.entryId);
  passed.push("idempotent command replay");

  await assert.rejects(
    () => engine.saveDraft(
      { modelKey: registered.modelKey, version: registered.version },
      created.entryId,
      { title: { "en-US": "changed" }, rank: 2 } as Record<string, JsonValue>,
      command("stale-write", 999),
    ),
    (error: unknown) => {
      expectCode(error, "CONTENT_REVISION_CONFLICT");
      return true;
    },
  );
  passed.push("revision conflict");

  const saved = await engine.saveDraft(
    { modelKey: registered.modelKey, version: registered.version },
    created.entryId,
    { title: { "en-US": "Contract case v2", "zh-CN": "契约案例 v2" }, rank: 2, related: { modelKey: relatedModel.modelKey, entryId: related.entryId } },
    command("entry-save", created.revision),
  );
  assert.equal(saved.replayed, false);
  const published = await engine.publishEntry(
    { modelKey: registered.modelKey, version: registered.version },
    created.entryId,
    command("entry-publish", saved.revision),
  );
  assert.equal(published.status, "published");
  passed.push("draft, revision and publication");

  const projection = pickPublished(await engine.getPublished({ modelKey: registered.modelKey }, created.entryId, "en-US"));
  assert.equal(projection.data.internalNote, undefined);
  assert.equal(projection.data.title, "Contract case v2");
  assert.deepEqual(projection.data.related, { modelKey: relatedModel.modelKey, entryId: related.entryId });
  passed.push("public projection and field permissions");

  const listed = await engine.listPublished({ modelKey: registered.modelKey, filters: [{ fieldKey: "rank", equals: 2 }] });
  assert.equal(listed.total, 1);
  passed.push("declared exact filter");

  await assert.rejects(
    () => engine.listPublished({ modelKey: registered.modelKey, filters: [{ fieldKey: "internalNote", equals: "private" }] }),
    (error: unknown) => {
      expectCode(error, "CONTENT_QUERY_NOT_ALLOWED");
      return true;
    },
  );
  passed.push("private query rejected");

  const preview = await engine.getPreview({ modelKey: registered.modelKey }, created.entryId, published.snapshotId!);
  assert.equal(preview.source.snapshotId, published.snapshotId);
  passed.push("fixed preview reference");

  const versionTwo = await engine.registerModel({
    ...model(),
    version: 2,
    fields: [...model().fields, { key: "summary", kind: "text", public: true }],
  }, command("model-v2-create"));
  await engine.publishModel({ modelKey: versionTwo.modelKey, version: versionTwo.version }, command("model-v2-publish"));
  const oldProjection = pickPublished(await engine.getPublished({ modelKey: registered.modelKey, version: registered.version }, created.entryId, "en-US"));
  assert.equal(oldProjection.data.summary, undefined);
  passed.push("model evolution keeps old snapshot readable");

  return { adapter: engine.manifest.adapterKey, passed };
}
