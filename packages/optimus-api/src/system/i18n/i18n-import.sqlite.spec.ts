import "reflect-metadata";
import { randomUUID } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nService } from "./i18n.service";
const migrations = readdirSync(join(__dirname, "../../migrations")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];
describe("i18n import (real SQLite migrations)", () => {
  let db: Connection, service: I18nService;
  beforeAll(async () => {
    db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", entities: [I18nEntryEntity], migrations, synchronize: false });
    await db.runMigrations(); service = new I18nService(db.getRepository(I18nEntryEntity));
  });
  afterAll(async () => db.close());
  beforeEach(async () => db.getRepository(I18nEntryEntity).clear());
  it("replace persists on a new query and export can restore an empty namespace", async () => {
    await service.create({ namespace: "audit", key: "search", translations: { "zh-CN": "旧", "en-US": "Old" }, remark: "context" });
    expect(await service.importNamespace("audit", { search: { translations: { "zh-CN": "新", "ja-JP": "検索" }, remark: "新备注" } }, "replace")).toEqual({ created: 0, updated: 1, skipped: 0 });
    expect(await service.publicRead("audit", "ja-JP")).toEqual({ search: "検索" });
    const file = await service.exportNamespace("audit");
    await db.getRepository(I18nEntryEntity).clear();
    expect((await service.importNamespace(file.namespace, file.entries, "merge")).created).toBe(1);
    expect(await service.exportNamespace("audit")).toEqual(file);
  });
  it("merge keeps existing text, fills whitespace and preserves remarks", async () => {
    await service.create({ namespace: "audit", key: "search", translations: { "zh-CN": "源", "en-US": " " }, remark: "kept" });
    await service.importNamespace("audit", { search: { translations: { "zh-CN": "override", "en-US": "Search" }, remark: "replaced" } }, "merge");
    const row = (await service.listEntries("audit")).list[0];
    expect(row.translations).toEqual({ "zh-CN": "源", "en-US": "Search" }); expect(row.remark).toBe("kept");
  });
  it("invalid later entries never partially write a batch", async () => {
    await expect(service.importNamespace("audit", { valid: { translations: { "zh-CN": "值" } }, invalid: { translations: { invalid: "bad" } } }, "merge")).rejects.toThrow();
    expect(await db.getRepository(I18nEntryEntity).count()).toBe(0);
  });
  it("namespace languages include entries on other pages and blank targets fall back", async () => {
    await service.create({ namespace: "audit", key: "a", translations: { "zh-CN": "中文", "en-US": " " } });
    await service.create({ namespace: "audit", key: "b", translations: { "ja-JP": "日本語" } });
    expect((await service.listNamespaces())[0].locales).toEqual(["en-US", "ja-JP", "zh-CN"]);
    expect(await service.publicRead("audit", "en-US")).toEqual({ a: "中文" });
  });
});
