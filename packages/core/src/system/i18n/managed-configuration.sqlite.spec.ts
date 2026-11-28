import "reflect-metadata";
import { randomUUID, randomBytes, createHmac } from "crypto";
import { readdirSync } from "fs";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { defaultSiteConfig } from "@mosaic-base/site-contract";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nNamespaceState } from "./entities/i18n-namespace-state.entity";
import { I18nService } from "./i18n.service";
import { ImportInput } from "./i18n-import";
import { SiteEntity } from "../site/site.entity";
import { SiteService } from "../site/site.service";
import { FederationApplicationEntity, FederationModuleEntity } from "../federation/test-helpers/historical-federation.entity";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";
import { STORAGE_ENTITIES } from "../oss/storage.entity";
import { OssEntity } from "../oss/oss.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";

const history = readdirSync(join(__dirname, "../../migrations")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];

describe("revisioned managed translations in an owned SQLite database", () => {
    let db: Connection, service: I18nService, site: SiteService, catalog: FileCatalog;
    const previousSecret = process.env.MOSAIC_PREVIEW_SECRET, secret = randomBytes(32).toString("hex");
    beforeAll(async () => {
        process.env.MOSAIC_PREVIEW_SECRET = secret;
        db = await createConnection({ name: randomUUID(), type: "better-sqlite3", database: ":memory:", synchronize: false, migrations: history,
            entities: [...STORAGE_ENTITIES, OssEntity, ArticleEntity, ArticleVersionEntity, CategoryEntity, I18nEntryEntity, I18nNamespaceState, SiteEntity, FederationModuleEntity, FederationApplicationEntity, ServiceRegistryEntity] });
        await db.runMigrations();
        service = new I18nService(db.getRepository(I18nEntryEntity)); catalog = new FileCatalog(db);
        site = new SiteService(db.getRepository(SiteEntity), catalog, new StorageTransactions(db));
        await db.getRepository(SiteEntity).save({ key: "main", config: defaultSiteConfig("https://site.example.test"), updatedBy: "fixture" });
    });
    afterAll(async () => { await db?.close(); if (previousSecret === undefined) delete process.env.MOSAIC_PREVIEW_SECRET; else process.env.MOSAIC_PREVIEW_SECRET = previousSecret; });
    const input = (namespace: string, key = "greeting") => ({ namespace, key, translations: { "zh-CN": "原文", "en-US": "Original" } });
    const confirmation = (file: ImportInput, preview: Awaited<ReturnType<I18nService["previewImport"]>>) => ({ ...file, expectedNamespaceRevision: preview.expectedNamespaceRevision, previewDigest: preview.previewDigest, previewToken: preview.previewToken });
    const commit = async (file: ImportInput, actor = "editor-a") => service.importNamespace(confirmation(file, await service.previewImport(file, actor)), actor);
    const resign = (token: string, changes: Record<string, unknown>) => {
        const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8"));
        const json = JSON.stringify({ ...payload, ...changes });
        return Buffer.from(json).toString("base64url") + "." + createHmac("sha256", secret).update(json).digest("base64url");
    };

    it("rejects stale row updates without losing another language and permits independent keys", async () => {
        const row = await service.create(input("entry-cas")), other = await service.create(input("entry-cas", "other"));
        const updated = await service.update(String(row.id), { expectedRevision: row.rowRevision, translations: { ...row.translations, "en-US": "Editor A" } });
        await expect(service.update(String(row.id), { expectedRevision: row.rowRevision, translations: { ...row.translations, "zh-CN": "旧页面" } })).rejects.toThrow("I18N_REVISION_CONFLICT");
        await service.update(String(other.id), { expectedRevision: other.rowRevision, remark: "Independent key" });
        await service.update(String(row.id), { expectedRevision: updated.rowRevision, remark: "Still editable" });
        expect((await service.publicRead("entry-cas", "en-US")).greeting).toBe("Editor A");
        const before = (await service.listEntries("entry-cas")).namespaceRevision;
        await expect(service.remove(String(row.id), { expectedRevision: row.rowRevision })).rejects.toThrow("I18N_REVISION_CONFLICT");
        expect((await service.listEntries("entry-cas")).namespaceRevision).toBe(before);
    });
    it("rejects injected create identity or owned metadata without changing another row", async () => {
        const row = await service.create(input("owned-id"));
        for (const extra of [{ id: row.id }, { rowRevision: 900 }, { createDate: "2020-01-01" }]) await expect(service.create({ ...input("injected-id"), ...extra } as any)).rejects.toThrow("I18N_INPUT_INVALID");
        expect((await db.getRepository(I18nEntryEntity).findOne(row.id)).namespace).toBe("owned-id");
        expect(await db.getRepository(I18nEntryEntity).count({ namespace: "injected-id" })).toBe(0);
    });
    it("shows every replacement/removal and applies exactly that signed diff while leaving unlisted keys", async () => {
        await service.create({ ...input("import-diff"), remark: "Old context" }); await service.create(input("import-diff", "unlisted"));
        const file: ImportInput = { namespace: "import-diff", mode: "replace", entries: { greeting: { translations: { "zh-CN": "新原文", "ja-JP": "検索" } } } };
        const preview = await service.previewImport(file, "editor-a");
        expect(preview.changes[0].locales).toEqual(expect.arrayContaining([{ locale: "en-US", before: "Original", after: null, kind: "removed" }, { locale: "ja-JP", before: null, after: "検索", kind: "added" }]));
        expect(preview.changes[0].remark).toEqual({ before: "Old context", after: null });
        const result = await service.importNamespace(confirmation(file, preview), "editor-a");
        expect(result).toMatchObject({ created: 0, updated: 1, skipped: 0, namespaceRevision: preview.expectedNamespaceRevision + 1 });
        expect(await service.publicRead("import-diff", "en-US")).toEqual({ greeting: "新原文", unlisted: "Original" });
        expect((await service.publicRead("import-diff", "ja-JP")).greeting).toBe("検索");
    });
    it("rejects a stale whole-namespace preview after insert, delete and identical recreation", async () => {
        const row = await service.create(input("namespace-aba"));
        const file: ImportInput = { namespace: "namespace-aba", mode: "replace", entries: { greeting: { translations: { "zh-CN": "Import" } } } };
        const preview = await service.previewImport(file, "editor-a");
        await service.remove(String(row.id), { expectedRevision: row.rowRevision });
        expect(await db.getRepository(I18nNamespaceState).findOne("namespace-aba")).toBeDefined();
        await expect(service.publicRead("namespace-aba", "zh-CN")).rejects.toThrow("I18N_NAMESPACE_NOT_FOUND");
        await service.create(input("namespace-aba"));
        await expect(service.importNamespace(confirmation(file, preview), "editor-a")).rejects.toThrow("I18N_NAMESPACE_REVISION_CONFLICT");
        const fresh = await service.previewImport(file, "editor-a");
        await service.create(input("namespace-aba", "another"));
        await expect(service.importNamespace(confirmation(file, fresh), "editor-a")).rejects.toThrow("I18N_NAMESPACE_REVISION_CONFLICT");
        expect((await service.publicRead("namespace-aba", "en-US")).greeting).toBe("Original");
    });
    it("requires a server-issued same-actor, same-purpose, unexpired proof for the exact input and mode", async () => {
        const file: ImportInput = { namespace: "confirmation", mode: "replace", entries: { key: { translations: { "zh-CN": "Value" } } } };
        const preview = await service.previewImport(file, "editor-a"), signed = confirmation(file, preview);
        await expect(service.importNamespace({ ...signed, previewToken: undefined } as any, "editor-a")).rejects.toThrow("CONFIGURATION_CONFIRMATION_REQUIRED");
        await expect(service.importNamespace({ ...signed, previewToken: preview.inputDigest }, "editor-a")).rejects.toThrow("CONFIGURATION_CONFIRMATION_INVALID");
        await expect(service.importNamespace(signed, "editor-b")).rejects.toThrow("CONFIGURATION_CONFIRMATION_ACTOR_MISMATCH");
        await expect(service.importNamespace({ ...signed, previewToken: resign(preview.previewToken, { aud: "article-preview" }) }, "editor-a")).rejects.toThrow("CONFIGURATION_CONFIRMATION_INVALID");
        await expect(service.importNamespace({ ...signed, previewToken: resign(preview.previewToken, { expiresAt: Date.now() - 1 }) }, "editor-a")).rejects.toThrow("CONFIGURATION_CONFIRMATION_EXPIRED");
        await expect(service.importNamespace({ ...signed, mode: "merge" }, "editor-a")).rejects.toThrow("I18N_IMPORT_PREVIEW_CONFLICT");
        await expect(service.importNamespace({ ...signed, entries: { key: { translations: { "zh-CN": "Changed" } } } }, "editor-a")).rejects.toThrow("I18N_IMPORT_PREVIEW_CONFLICT");
        expect(await db.getRepository(I18nEntryEntity).count({ namespace: file.namespace })).toBe(0);
        expect(await service.importNamespace(signed, "editor-a")).toMatchObject({ created: 1 });
    });
    it("validates the entire batch before writes and enforces UTF-8/entry limits", async () => {
        await expect(service.previewImport({ namespace: "invalid-batch", mode: "merge", entries: { valid: { translations: { "zh-CN": "Value" } }, invalid: { translations: { wrong_locale: "bad" } } } }, "editor-a")).rejects.toThrow("I18N_TRANSLATIONS_INVALID");
        await expect(service.previewImport({ namespace: "invalid-batch", mode: "merge", entries: { large: { translations: { "zh-CN": "中".repeat(360000) } } } }, "editor-a")).rejects.toThrow("I18N_IMPORT_TOO_LARGE");
        await expect(service.previewImport({ namespace: "invalid-batch", mode: "merge", entries: Object.fromEntries(Array.from({ length: 5001 }, (_, i) => ["key" + i, { translations: {} }])) }, "editor-a")).rejects.toThrow("I18N_IMPORT_ENTRIES_INVALID");
        expect(await db.getRepository(I18nEntryEntity).count({ namespace: "invalid-batch" })).toBe(0);
    });
    it("keeps merge as fill-only and translation tools compare the row they actually read", async () => {
        const row = await service.create({ namespace: "translation-tool", key: "search", translations: { "zh-CN": "源", "en-US": " " }, remark: "Kept" });
        const missing = await service.listMissing("translation-tool", "en-US"); expect(missing[0].rowRevision).toBe(row.rowRevision);
        const translated = await service.writeTranslation({ entryId: String(row.id), namespace: "translation-tool", key: "search", locale: "en-US", text: "  Search  ", expectedRevision: row.rowRevision });
        await expect(service.writeTranslation({ entryId: String(row.id), namespace: "translation-tool", key: "search", locale: "ja-JP", text: "検索", expectedRevision: row.rowRevision })).rejects.toThrow("I18N_REVISION_CONFLICT");
        await expect(service.writeTranslation({ entryId: String(row.id), namespace: "translation-tool", key: "search", locale: "en-US", text: "Overwrite", expectedRevision: translated.rowRevision })).rejects.toThrow("I18N_TRANSLATION_EXISTS");
        await commit({ namespace: "translation-tool", mode: "merge", entries: { search: { translations: { "zh-CN": "Do not overwrite", "ja-JP": "検索" }, remark: "Do not overwrite" } } });
        const current = (await service.listEntries("translation-tool")).list[0];
        expect(current.translations).toEqual({ "zh-CN": "源", "en-US": "Search", "ja-JP": "検索" }); expect(current.remark).toBe("Kept");
    });
    it("does not advance row/content revisions for a no-op and keeps empty metadata out of public namespaces", async () => {
        const row = await service.create(input("no-op")), before = (await service.listEntries("no-op")).namespaceRevision;
        expect((await service.update(String(row.id), { expectedRevision: row.rowRevision, translations: row.translations })).rowRevision).toBe(row.rowRevision);
        expect((await commit({ namespace: "no-op", mode: "merge", entries: { greeting: { translations: row.translations } } })).namespaceRevision).toBe(before);
        await commit({ namespace: "empty-metadata", mode: "merge", entries: {} });
        expect(await db.getRepository(I18nNamespaceState).findOne("empty-metadata")).toBeDefined();
        expect((await service.listNamespaces()).some(row => row.namespace === "empty-metadata")).toBe(false);
        await expect(service.publicRead("empty-metadata", "zh-CN")).rejects.toThrow("I18N_NAMESPACE_NOT_FOUND");
    });
    it("does not write a translation from an old key identity into a deleted-and-recreated entry", async () => {
        const old = await service.create({ namespace: "tool-aba", key: "key", translations: { "zh-CN": "Old source" } });
        await service.remove(String(old.id), { expectedRevision: old.rowRevision });
        const current = await service.create({ namespace: old.namespace, key: old.key, translations: { "zh-CN": "New source" } });
        await expect(service.writeTranslation({ entryId: String(old.id), namespace: old.namespace, key: old.key, locale: "en-US", text: "Old translation", expectedRevision: old.rowRevision })).rejects.toThrow();
        expect((await service.findEntry(String(current.id))).translations["en-US"]).toBeUndefined();
    });
    it("rejects one of two same-baseline writes without a second namespace revision", async () => {
        const row = await service.create(input("parallel-row")), before = (await service.listEntries("parallel-row")).namespaceRevision;
        const results = await Promise.allSettled([service.update(String(row.id), { expectedRevision: row.rowRevision, remark: "A" }), service.update(String(row.id), { expectedRevision: row.rowRevision, remark: "B" })]);
        expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
        expect((await service.listEntries("parallel-row")).namespaceRevision).toBe(before + 1);
    });
    it("queues a real entry save until another domain rolls back and never acknowledges a rolled-back write", async () => {
        let entered: () => void, release: () => void, settled = false;
        const started = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
        const validate = catalog.validatePublicReferences.bind(catalog);
        const held = jest.spyOn(catalog, "validatePublicReferences").mockImplementationOnce(async (...args) => { await validate(...args); entered(); await barrier; throw new Error("FIXTURE_SITE_FAILURE"); });
        const state = await site.getManaged();
        const siteWrite = site.update({ config: state.config, expectedRevision: state.revision }, "editor-a").catch(error => error);
        await started;
        const creation = service.create(input("cross-domain")).then(value => { settled = true; return value; });
        try { await new Promise(resolve => setImmediate(resolve)); expect(settled).toBe(false); }
        finally { release(); await siteWrite; held.mockRestore(); }
        expect((await creation).id).toBeDefined();
        expect(await db.getRepository(I18nEntryEntity).count({ namespace: "cross-domain" })).toBe(1);
    });
});
