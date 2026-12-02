import "reflect-metadata";
import { randomUUID, randomBytes } from "crypto";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Connection, createConnection, Repository } from "typeorm";
import { I18nService } from "./i18n.service";
import { I18nEntryEntity } from "./entities/i18n-entry.entity";
import { I18nNamespaceState } from "./entities/i18n-namespace-state.entity";
import { ImportInput } from "./i18n-import";
import { ManagedConfigurationRevisions1792500000000 } from "../../migrations/1792500000000-ManagedConfigurationRevisions";
import { SiteEntity } from "../site/site.entity";
import { FederationModuleEntity, FederationApplicationEntity, FederationRevisionState } from "../federation/test-helpers/historical-federation.entity";

import { SiteService } from "../site/site.service";
import { FederationService } from "../federation/test-helpers/historical-federation.service";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
import { STORAGE_ENTITIES } from "../oss/storage.entity";
import { OssEntity } from "../oss/oss.entity";
import { ContentWriteReceipt } from "../article/entities/content-write-receipt.entity";
import { ArticleOperationLogEntity } from "../article/entities/article-operation-log.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleService } from "../article/article.service";
import { ServiceRegistryEntity } from "../service-ops/service-registry.entity";

// This fixture still exercises the historical per-app federation service and its tables.
// The schema is frozen before RetirePerAppFederation (1794900000000) so the historical federation
// tables still exist. CategoryTranslations (1795800000000) is pulled in explicitly despite the freeze:
// it only adds op_sys_category.translations (leaving the federation tables intact) and the
// language-impact test reads that column through article publishing.
const history = readdirSync(join(__dirname, "../../migrations"))
    .filter(name => /^\d{13}-.+\.ts$/.test(name) && (name.slice(0, 13) < "1794900000000" || name.startsWith("1795800000000-CategoryTranslations")))
    .sort()
    .flatMap(name => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];
for (const engine of ["sqlite", "mysql"] as const) {
    const suite = engine === "mysql" && !process.env.MOSAIC_CONFIGURATION_TEST_MYSQL_PORT ? describe.skip : describe;
    suite(`configuration revisions across independent ${engine} connections`, () => {
        let first: Connection, second: Connection, a: I18nService, b: I18nService, directory: string;
        const previousSecret = process.env.MOSAIC_PREVIEW_SECRET;
        beforeAll(async () => {
            process.env.MOSAIC_PREVIEW_SECRET = randomBytes(32).toString("hex");
            directory = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-config-concurrency-")));
            const source: any = engine === "sqlite" ? { type: "better-sqlite3", database: join(directory, "owned.sqlite"), prepareDatabase(db: any) { db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 10"); } } : { type: "mysql", host: "127.0.0.1", port: Number(process.env.MOSAIC_CONFIGURATION_TEST_MYSQL_PORT), username: "root", password: process.env.MOSAIC_CONFIGURATION_TEST_MYSQL_PASSWORD, database: "configuration_acceptance" };
            const options = { ...source, synchronize: false, migrations: history, entities: [I18nEntryEntity, I18nNamespaceState, SiteEntity, FederationModuleEntity, FederationApplicationEntity, FederationRevisionState, ServiceRegistryEntity, ...STORAGE_ENTITIES, OssEntity, ContentWriteReceipt, ArticleOperationLogEntity, ArticleEntity, ArticleVersionEntity, CategoryEntity] };
            first = await createConnection({ ...options, name: randomUUID(), migrations: history.filter(item => item !== ManagedConfigurationRevisions1792500000000 && item.name !== "FederationRevisionIdentity1792600000000") });
            await first.runMigrations();
            await first.query("INSERT INTO op_sys_i18n_entry(namespace, `key`, translations, remark) VALUES (?, ?, ?, ?)", ["migrated-ns", "original", JSON.stringify({ "zh-CN": "Existing" }), "Existing context"]);
            await first.query("INSERT INTO op_sys_federation_module(`key`, name, target, entry, expose, enabled) VALUES (?, ?, ?, ?, ?, ?)",["migrated-mf","Original MF","browser","https://mf.example.test/mf-manifest.json","./sdk",true]);
            await first.close();
            first = await createConnection({ ...options, name: randomUUID() }); await first.runMigrations();
            second = await createConnection({ ...options, name: randomUUID() });
            a = new I18nService(first.getRepository(I18nEntryEntity)); b = new I18nService(second.getRepository(I18nEntryEntity));
        }, 120000);
        afterAll(async () => { await second?.close(); if (first?.isConnected) await first.close(); rmSync(directory, { recursive: true, force: true }); if (previousSecret === undefined) delete process.env.MOSAIC_PREVIEW_SECRET; else process.env.MOSAIC_PREVIEW_SECRET = previousSecret; });
        const entry = (namespace: string, key = "key") => ({ namespace, key, translations: { "zh-CN": "Original", "en-US": "Original" } });
        const confirmed = (input: ImportInput, preview: Awaited<ReturnType<I18nService["previewImport"]>>) => ({ ...input, expectedNamespaceRevision: preview.expectedNamespaceRevision, previewDigest: preview.previewDigest, previewToken: preview.previewToken });

        const siteFor = (db: Connection) => new SiteService(db.getRepository(SiteEntity), new FileCatalog(db), new StorageTransactions(db));
        const oneWinner = (results: PromiseSettledResult<any>[]) => {
            expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
            expect((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({status:409});
        };
        it("protects the complete site configuration through independent creation and update races", async () => {
            const left = siteFor(first), right = siteFor(second), initial = await left.getManaged();
            const create = await Promise.allSettled([left.update({config:initial.config,expectedRevision:0},"site-a"),right.update({config:initial.config,expectedRevision:0},"site-b")]);
            oneWinner(create);
            const stored = await left.getManaged(); expect(stored.revision).toBe(1);
            const candidate = (name: string) => ({...stored.config,copy:{...stored.config.copy,"en-US":{...stored.config.copy["en-US"],name}}});
            oneWinner(await Promise.allSettled([left.update({config:candidate("Site A"),expectedRevision:stored.revision},"site-a"),right.update({config:candidate("Site B"),expectedRevision:stored.revision},"site-b")]));
            expect((await right.getManaged()).revision).toBe(2);
            expect(["Site A","Site B"]).toContain((await left.getResolved("en-US")).name);
        });
        it("rechecks actual published language impact after another connection publishes", async () => {
            const site = siteFor(first), state = await site.getManaged(), input = {config:{...state.config,enabledLanguages:["zh-CN"],defaultLanguage:"zh-CN",copy:{"zh-CN":state.config.copy["zh-CN"]}},expectedRevision:state.revision};
            const preview = await site.previewLanguageImpact(input,"operator");
            const otherSite = siteFor(second), articles = new ArticleService(second.getRepository(ArticleEntity),second.getRepository(ArticleVersionEntity),second.getRepository(CategoryEntity),otherSite,new StorageTransactions(second),new FileCatalog(second));
            const category = await second.getRepository(CategoryEntity).save({name:"Config impact",code:"config-impact",isBuiltIn:false,sortWeight:0});
            const article = await articles.create({commandId:randomUUID(),title:"Impact",slug:"config-impact",categoryId:category.id,language:"en-US",content:"<p>Retained article</p>"},"operator");
            await articles.publish(article.id,{commandId:randomUUID(),expectedRevision:article.editRevision,versionId:article.versionId},"operator");
            await expect(site.update({...input,confirmation:preview.confirmation},"operator")).rejects.toThrow("SITE_LANGUAGE_IMPACT_CHANGED");
            const current = await site.previewLanguageImpact(input,"operator");expect(current.impact.affectedArticles).toBe(1);
            const saved = await site.update({...input,confirmation:current.confirmation},"operator");
            await expect(otherSite.getResolved("en-US")).rejects.toThrow("not enabled");
            expect(await second.getRepository(ArticleEntity).count({id:article.id})).toBe(1);
            await site.update({config:state.config,expectedRevision:saved.revision},"operator");
        });
        it("rejects stale MF module and mapping writes/deletes across separate pools", async () => {
            const left = new FederationService(first), right = new FederationService(second);
            const fields = {name:"Module",target:"browser",entry:"https://mf.example.test/mf-manifest.json",expose:"./sdk",enabled:true};
            const module = await left.saveModule("racing-mf",fields,true);
            oneWinner(await Promise.allSettled([left.saveModule(module.key,{...fields,name:"A",expectedRevision:module.rowRevision}),right.saveModule(module.key,{...fields,name:"B",expectedRevision:module.rowRevision})]));
            await expect(left.removeModule(module.key,{expectedRevision:module.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
            const config = {name:"App",enabled:true,ownerServiceKey:null,browser:{shell:module.key,bindings:{}},node:null,expectedRevision:0};
            oneWinner(await Promise.allSettled([left.saveApplication("racing-app",config),right.saveApplication("racing-app",config)]));
            const app = await left.getApplication("racing-app");
            oneWinner(await Promise.allSettled([left.saveApplication(app.appId,{...config,name:"App A",expectedRevision:app.rowRevision}),right.saveApplication(app.appId,{...config,name:"App B",expectedRevision:app.rowRevision})]));
            await expect(right.removeApplication(app.appId,{expectedRevision:app.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
            const currentModule = await left.getModule(module.key);
            await expect(right.removeModule(module.key,{expectedRevision:currentModule.rowRevision})).rejects.toThrow("referenced");
            expect(JSON.stringify(await left.browserBootstrap(app.appId))).not.toContain("rowRevision");
            await right.removeApplication(app.appId,{expectedRevision:app.rowRevision+1});
            await left.removeModule(module.key,{expectedRevision:currentModule.rowRevision});
        });
        it("rolls back MF revision admission when its resource write fails", async () => {
            const service = new FederationService(first), other = new FederationService(second);
            const fields = {name:"Atomic MF",target:"browser",entry:"https://mf.example.test/mf-manifest.json",expose:"./sdk",enabled:true};
            const original = await service.saveModule("mf-rollback",fields,true), update=Repository.prototype.update;
            const failure=jest.spyOn(Repository.prototype as any,"update").mockImplementation(function(this:Repository<any>,criteria:any,data:any){
                if(this.metadata.tableName==="op_sys_federation_module")throw new Error("INJECTED_MF_WRITE_FAILURE");
                return update.call(this,criteria,data);
            });
            try {await expect(other.saveModule(original.key,{...fields,expectedRevision:original.rowRevision,name:"Rejected"})).rejects.toThrow("INJECTED_MF_WRITE_FAILURE");}
            finally {failure.mockRestore();}
            expect((await service.getModule(original.key)).name).toBe("Atomic MF");
            expect((await other.saveModule(original.key,{...fields,expectedRevision:original.rowRevision,name:"Accepted"})).rowRevision).toBe(original.rowRevision+1);
        });
        it("keeps MF control identities after deletion and rejects old pages after key reuse", async () => {
            const left = new FederationService(first), right = new FederationService(second);
            const fields = {name:"Identity",target:"browser",entry:"https://mf.example.test/mf-manifest.json",expose:"./sdk",enabled:true};
            const original = await left.saveModule("mf-identity",fields,true);
            const input = {name:"App identity",enabled:true,ownerServiceKey:null,browser:{shell:original.key,bindings:{}},node:null,expectedRevision:0};
            const oldApp = await left.saveApplication("app-identity",input);
            await right.removeApplication(oldApp.appId,{expectedRevision:oldApp.rowRevision});
            const recreatedApp = await left.saveApplication(oldApp.appId,input);
            expect(recreatedApp.rowRevision).toBeGreaterThan(oldApp.rowRevision);
            await expect(right.saveApplication(oldApp.appId,{...input,expectedRevision:oldApp.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
            await expect(right.removeApplication(oldApp.appId,{expectedRevision:oldApp.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
            await right.removeApplication(oldApp.appId,{expectedRevision:recreatedApp.rowRevision});
            await right.removeModule(original.key,{expectedRevision:original.rowRevision});
            const recreatedModule = await left.saveModule(original.key,fields,true);
            expect(recreatedModule.rowRevision).toBeGreaterThan(original.rowRevision);
            await expect(right.removeModule(original.key,{expectedRevision:original.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
            await expect(right.saveModule(original.key,{...fields,expectedRevision:original.rowRevision})).rejects.toThrow("MF_REVISION_CONFLICT");
        });
        it("migrates current data without rewriting it and enforces the namespace identity", async () => {
            const row = (await a.listEntries("migrated-ns")).list[0]; expect(row.rowRevision).toBe(1); expect(row.remark).toBe("Existing context");
            expect((await second.getRepository(I18nNamespaceState).findOneOrFail("migrated-ns")).contentRevision).toBe(1);
            await expect(second.getRepository(I18nNamespaceState).insert({ namespace: "migrated-ns", contentRevision: 999 })).rejects.toThrow();
            const runner = first.createQueryRunner();
            try {
                await new ManagedConfigurationRevisions1792500000000().up(runner);
                for (const name of ["op_sys_i18n_entry", "op_sys_site", "op_sys_federation_module", "op_sys_federation_application"]) expect((await runner.getTable(name)).findColumnByName("row_revision").default).toBeDefined();
            } finally { await runner.release(); }
            expect((await b.publicRead("migrated-ns", "en-US")).original).toBe("Existing");
            const federation = new FederationService(second), old = await federation.getModule("migrated-mf");
            expect(old.rowRevision).toBe(1);expect(old.name).toBe("Original MF");
            const {rowRevision,...fields}=old;
            expect((await federation.saveModule(old.key,{...fields,expectedRevision:rowRevision,name:"Migrated edit"})).rowRevision).toBe(2);

        });
        it("allows only one same-row baseline to commit and rolls back the losing namespace change", async () => {
            const row = await a.create(entry("racing-row")), base = (await a.listEntries(row.namespace)).namespaceRevision;
            const writes = await Promise.allSettled([a.update(String(row.id), { expectedRevision: row.rowRevision, remark: "First" }), b.update(String(row.id), { expectedRevision: row.rowRevision, remark: "Second" })]);
            expect(writes.filter(result => result.status === "fulfilled")).toHaveLength(1);
            expect((writes.find(result => result.status === "rejected") as PromiseRejectedResult).reason.getStatus()).toBe(409);
            expect((await b.findEntry(String(row.id))).rowRevision).toBe(row.rowRevision + 1);
            expect((await a.listEntries(row.namespace)).namespaceRevision).toBe(base + 1);
        });
        it("lets independent keys commit despite a shared namespace revision", async () => {
            const one = await a.create(entry("independent-keys", "one")), two = await a.create(entry("independent-keys", "two")), base = (await a.listEntries(one.namespace)).namespaceRevision;
            await Promise.all([a.update(String(one.id), { expectedRevision: one.rowRevision, remark: "First key" }), b.update(String(two.id), { expectedRevision: two.rowRevision, remark: "Second key" })]);
            expect((await b.findEntry(String(one.id))).remark).toBe("First key"); expect((await a.findEntry(String(two.id))).remark).toBe("Second key");
            expect((await a.listEntries(one.namespace)).namespaceRevision).toBe(base + 2);
        });
        it("commits one of two confirmed imports as a whole batch without mixing their keys", async () => {
            const input = (key: string): ImportInput => ({ namespace: "parallel-import", mode: "replace", entries: { [key]: { translations: { "zh-CN": key } }, shared: { translations: { "zh-CN": key } } } });
            const left = input("left"), right = input("right"), leftPreview = await a.previewImport(left, "left-actor"), rightPreview = await b.previewImport(right, "right-actor");
            const results = await Promise.allSettled([a.importNamespace(confirmed(left, leftPreview), "left-actor"), b.importNamespace(confirmed(right, rightPreview), "right-actor")]);
            expect(results.filter(result => result.status === "fulfilled")).toHaveLength(1);
            expect((results.find(result => result.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({status:409});
            const messages = await a.publicRead(left.namespace, "zh-CN"), winner = messages.shared;
            expect(Object.keys(messages).sort()).toEqual([winner, "shared"].sort());
            expect((await a.listEntries(left.namespace)).namespaceRevision).toBe(1);
        });
        it("preserves metadata across deletion/recreation and rejects the old preview on either connection", async () => {
            const row = await a.create(entry("cross-connection-aba")), file: ImportInput = { namespace: row.namespace, mode: "replace", entries: { key: { translations: { "zh-CN": "Import" } } } };
            const preview = await b.previewImport(file, "actor");
            await b.remove(String(row.id), { expectedRevision: row.rowRevision }); await expect(a.publicRead(row.namespace, "zh-CN")).rejects.toThrow("I18N_NAMESPACE_NOT_FOUND");
            await a.create(entry(row.namespace));
            await expect(b.importNamespace(confirmed(file, preview), "actor")).rejects.toThrow("I18N_NAMESPACE_REVISION_CONFLICT");
            expect((await a.publicRead(row.namespace, "zh-CN")).key).toBe("Original");
        });
        it("rolls back both earlier inserts and namespace admission when a later SQL write fails", async () => {
            const file: ImportInput = { namespace: "rollback-batch", mode: "replace", entries: { first: { translations: { "zh-CN": "First" } }, second: { translations: { "zh-CN": "Second" } } } };
            const preview = await a.previewImport(file, "actor");
            await first.query(engine === "sqlite"
                ? "CREATE TRIGGER fail_i18n_insert BEFORE INSERT ON op_sys_i18n_entry WHEN NEW.namespace = 'rollback-batch' AND NEW.`key` = 'second' BEGIN SELECT RAISE(ABORT, 'INJECTED_ENTRY_INSERT_FAILURE'); END"
                : "CREATE TRIGGER fail_i18n_insert BEFORE INSERT ON op_sys_i18n_entry FOR EACH ROW BEGIN IF NEW.namespace = 'rollback-batch' AND NEW.`key` = 'second' THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'INJECTED_ENTRY_INSERT_FAILURE'; END IF; END");
            try {
                await expect(b.importNamespace(confirmed(file, preview), "actor")).rejects.toThrow("INJECTED_ENTRY_INSERT_FAILURE");
            } finally {
                await first.query("DROP TRIGGER fail_i18n_insert");
            }
            expect(await first.getRepository(I18nEntryEntity).count({ namespace: file.namespace })).toBe(0);
            expect((await a.listEntries(file.namespace)).namespaceRevision).toBe(preview.expectedNamespaceRevision);
            expect((await a.importNamespace(confirmed(file, preview), "actor")).created).toBe(2);
        });
        it("keeps exact key identities consistent between preview and insertion", async () => {
            await a.create(entry("key-case", "Title"));
            const file: ImportInput = { namespace: "key-case", mode: "replace", entries: { title: { translations: { "zh-CN": "Distinct" } } } };
            const preview = await a.previewImport(file, "actor"); expect(preview.created).toBe(1);
            expect((await b.importNamespace(confirmed(file, preview), "actor")).created).toBe(1);
            expect(await a.publicRead(file.namespace, "zh-CN")).toEqual({ Title: "Original", title: "Distinct" });
        });
        it("does not attach a pending translation to a recreated key with the same row revision", async () => {
            const original = await a.create({ namespace: "translation-identity", key: "word", translations: { "zh-CN": "Old source" } });
            const captured = (await a.listMissing(original.namespace, "en-US"))[0];
            await b.remove(String(original.id), { expectedRevision: original.rowRevision });
            const current = await a.create({ namespace: original.namespace, key: original.key, translations: { "zh-CN": "New source" } });
            const input = { entryId: captured.entryId, namespace: original.namespace, key: original.key, locale: "en-US", text: "Pending old translation", expectedRevision: captured.rowRevision };
            await expect(b.writeTranslation(input)).rejects.toThrow("I18N_ENTRY_NOT_FOUND");
            expect((await a.findEntry(String(current.id))).rowRevision).toBe(1);
            await b.writeTranslation({ ...input, entryId: String(current.id), text: "New translation", expectedRevision: current.rowRevision });
            expect((await a.publicRead(current.namespace, "en-US")).word).toBe("New translation");
            expect((await a.listEntries(current.namespace)).namespaceRevision).toBe(4);
        });
    });
}
