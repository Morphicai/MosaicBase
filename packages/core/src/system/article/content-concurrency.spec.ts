import "reflect-metadata";
import { randomUUID } from "crypto";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { Connection, createConnection } from "typeorm";
import { ArticleService } from "./article.service";
import { ArticleEntity } from "./entities/article.entity";
import { ContentWriteReceipt } from "./entities/content-write-receipt.entity";
import { ArticleOperationLogEntity } from "./entities/article-operation-log.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteEntity } from "../site/site.entity";
import { STORAGE_ENTITIES } from "../oss/storage.entity";
import { OssEntity } from "../oss/oss.entity";
import { StorageTransactions } from "../oss/storage-transaction.service";
import { FileCatalog } from "../oss/file-catalog.service";
import { SiteService } from "../site/site.service";
import { StorageCredentialService } from "../oss/storage-credential.service";
import { StorageRegistry } from "../oss/storage-registry.service";
import { StorageConfigurationService } from "../oss/storage-configuration.service";
import { StorageOperationService } from "../oss/storage-operation.service";
import { FileService } from "../oss/file.service";
import { imageFile, streamBytes } from "../oss/test-helpers/storage-fixture";

const history = readdirSync(join(__dirname, "../../migrations")).filter(name => /^\d{13}-.+\.ts$/.test(name)).sort().flatMap(name => Object.values(require(join(__dirname, "../../migrations", name)))) as any[];
for (const engine of ["sqlite", "mysql"] as const) {
    const suite = engine === "mysql" && !process.env.MOSAIC_CONTENT_TEST_MYSQL_PORT ? describe.skip : describe;
    suite(`content commands across independent ${engine} connections`, () => {
        let first: Connection, second: Connection, a: ArticleService, b: ArticleService, categoryId: number, directory: string;
        const command = (expectedRevision: number) => ({ commandId: randomUUID(), expectedRevision });
        const draft = () => ({ commandId: randomUUID(), title: "Concurrent", content: "<p>original</p>", slug: "race-" + randomUUID(), categoryId });
        beforeAll(async () => {
            directory = realpathSync(mkdtempSync(join(tmpdir(), "mosaic-content-concurrency-")));
            const source: any = engine === "sqlite" ? { type: "better-sqlite3", database: join(directory, "owned.sqlite"), prepareDatabase(db: any) { db.pragma("journal_mode = WAL"); db.pragma("busy_timeout = 10"); } } : {
                type: "mysql", host: "127.0.0.1", port: Number(process.env.MOSAIC_CONTENT_TEST_MYSQL_PORT), username: "root", password: process.env.MOSAIC_CONTENT_TEST_MYSQL_PASSWORD, database: "content_acceptance",
            };
            const options = { ...source, synchronize: false, entities: [...STORAGE_ENTITIES, OssEntity, ArticleEntity, ArticleVersionEntity, ContentWriteReceipt, ArticleOperationLogEntity, CategoryEntity, SiteEntity], migrations: history };
            first = await createConnection({ ...options, name: randomUUID() });
            await first.runMigrations();
            second = await createConnection({ ...options, name: randomUUID() });
            const service = (db: Connection) => {
                const tx = new StorageTransactions(db), catalog = new FileCatalog(db);
                return new ArticleService(db.getRepository(ArticleEntity), db.getRepository(ArticleVersionEntity), db.getRepository(CategoryEntity), new SiteService(db.getRepository(SiteEntity), catalog, tx), tx, catalog);
            };
            a = service(first); b = service(second);
            categoryId = (await first.getRepository(CategoryEntity).save({ name: "Concurrent content", code: "concurrent-" + randomUUID(), isBuiltIn: false, sortWeight: 0 })).id;
        }, 120000);
        afterAll(async () => { await second?.close(); await first?.close(); rmSync(directory, { recursive: true, force: true }); });

        it("runs portable migration, unique actor commands and indexed expiry without storing content", async () => {
            const runner = first.createQueryRunner();
            try {
                expect((await runner.getTable("op_sys_article")).findColumnByName("edit_revision").default).toBeDefined();
                const table = await runner.getTable("op_content_write_receipt");
                expect(table.indices.map(index => index.name)).toEqual(expect.arrayContaining(["uk_content_command_actor", "idx_content_command_expiry"]));
                const input = draft(), saved = await a.create(input, "schema-editor");
                const receipt = await second.getRepository(ContentWriteReceipt).findOneOrFail({ actorId: "schema-editor", commandId: input.commandId });
                expect(receipt.result).toEqual(saved);
                expect(Number(receipt.expiresAt)).toBeGreaterThan(Date.now() + 23 * 3600000);
                expect(JSON.stringify(receipt)).not.toContain("<p>");
                await expect(first.getRepository(ContentWriteReceipt).insert({ ...receipt, receiptId: randomUUID() })).rejects.toThrow();
            } finally { await runner.release(); }
        });
        it("commits exactly one same-baseline save and rejects the other with no extra snapshot", async () => {
            const original = await a.create(draft(), "editor-a");
            const results = await Promise.allSettled([a.update(original.id, { ...command(original.editRevision), content: "<p>A</p>" }, "editor-a"), b.update(original.id, { ...command(original.editRevision), content: "<p>B</p>" }, "editor-b")]);
            expect(results.filter(row => row.status === "fulfilled")).toHaveLength(1);
            expect((results.find(row => row.status === "rejected") as PromiseRejectedResult).reason.getStatus()).toBe(409);
            const current = await a.findOne(original.id);
            expect(current.editRevision).toBe(original.editRevision + 1);
            expect(await second.getRepository(ArticleVersionEntity).count({ articleId: original.id })).toBe(2);
        });
        it("replays a racing duplicate create once, while other actors cannot claim the receipt", async () => {
            const input = draft();
            const [one, two] = await Promise.all([a.create(input, "retry-editor"), b.create(input, "retry-editor")]);
            expect(two).toEqual(one);
            expect(await first.getRepository(ArticleEntity).count({ slug: input.slug })).toBe(1);
            await expect(b.create(input, "other-editor")).rejects.toThrow("ARTICLE_SLUG_ALREADY_EXISTS");
            expect(await first.getRepository(ContentWriteReceipt).count({ commandId: input.commandId })).toBe(1);
        });
        it("rolls back the revision and receipt when validation fails, and prevents stale lifecycle writes", async () => {
            const one = await a.create(draft(), "editor-a"), bad = { ...command(one.editRevision), content: '<img src="/api/proxy/file/unknown">' };
            await expect(b.update(one.id, bad, "editor-b")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            expect((await a.findOne(one.id)).editRevision).toBe(one.editRevision);
            expect(await first.getRepository(ContentWriteReceipt).count({ commandId: bad.commandId })).toBe(0);
            const published = await a.publish(one.id, { ...command(one.editRevision), versionId: one.versionId }, "editor-a");
            for (const operation of [() => b.archive(one.id, command(one.editRevision), "editor-b"), () => b.remove(one.id, command(one.editRevision), "editor-b"), () => b.updateScheduledTime(one.id, { ...command(one.editRevision), scheduledAt: null }, "editor-b")]) await expect(operation()).rejects.toThrow("CONTENT_REVISION_CONFLICT");
            expect((await a.findOne(one.id)).editRevision).toBe(published.editRevision);
            expect((await a.findOneForPublic(one.id, one.language)).content).toBe("<p>original</p>");
        });
        it("coordinates real Local media deletion and article publication across both connections", async () => {
            const previous = { provider: process.env.STORAGE_PROVIDER, directory: process.env.STORAGE_DATA_DIR };
            process.env.STORAGE_PROVIDER = "local"; process.env.STORAGE_DATA_DIR = directory;
            const credentials = new StorageCredentialService(), catalogA = new FileCatalog(first), catalogB = new FileCatalog(second);
            const txA = new StorageTransactions(first), txB = new StorageTransactions(second), registryA = new StorageRegistry(first, credentials), registryB = new StorageRegistry(second, credentials);
            const configurationA = new StorageConfigurationService(first, txA, credentials, registryA), configurationB = new StorageConfigurationService(second, txB, credentials, registryB);
            const filesA = new FileService(first, txA, configurationA, registryA, catalogA, new StorageOperationService(first, txA, registryA));
            const filesB = new FileService(second, txB, configurationB, registryB, catalogB, new StorageOperationService(second, txB, registryB));
            const actor = { kind: "admin" as const, userId: "media-editor", account: "media-editor" };
            try {
                await configurationA.onApplicationBootstrap();
                // Earlier content commands intentionally created an empty storage policy.
                // Configure an actual Local connection explicitly; bootstrap must not override it.
                const configuration = await configurationA.snapshot();
                const local = await configurationA.create({ key: "content-local", name: "Content Local", provider: "local", locator: { rootId: "default", prefix: "content" }, expectedConfigRevision: configuration.configRevision }, actor.userId);
                expect((await configurationA.test(local.storageId, local.revisionId, actor.userId)).passed).toBe(true);
                const tested = await configurationA.snapshot();
                await configurationA.commit({ expectedConfigRevision: tested.configRevision, defaultStorageId: local.storageId, rules: {}, changes: [{ storageId: local.storageId, expectedRowRevision: 0, revisionId: local.revisionId, state: "enabled" }] });
                const image = await filesA.upload(imageFile(), { uploadId: randomUUID(), purpose: "article-image", business: "content-concurrency", accessType: "public" }, actor);
                const original = await a.create(draft(), actor.userId);
                const saved = await a.update(original.id, { ...command(original.editRevision), content: `<p><img src="${image.url}"></p>` }, actor.userId);
                await expect(filesB.delete(image.id, actor)).rejects.toThrow("MEDIA_REFERENCED_BY_ARTICLE");
                const published = await a.publish(original.id, { ...command(saved.editRevision), versionId: saved.versionId }, actor.userId);
                expect((await b.findOneForPublic(original.id, original.language)).content).toContain(image.url);
                expect(await streamBytes(await filesB.readKey(image.fileKey))).toEqual(imageFile().buffer);
                // Remove only this owned draft. Hold actual deletion I/O after its DB admission,
                // then verify another connection cannot attach or publish its soon-deleted bytes.
                const disposable = await filesA.upload(imageFile(), { uploadId: randomUUID(), purpose: "article-image", business: "content-delete", accessType: "public" }, actor);
                let entered: () => void, release: () => void;
                const started = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
                const acquire = registryB.acquire.bind(registryB);
                jest.spyOn(registryB, "acquire").mockImplementation(async (...args) => {
                    const lease = await acquire(...args), driver = lease.driver;
                    return { ...lease, driver: { put: driver.put.bind(driver), head: driver.head.bind(driver), getStream: driver.getStream.bind(driver), delete: async input => { entered(); await barrier; await driver.delete(input); } } };
                });
                const deletion = filesB.delete(disposable.id, actor);
                await Promise.race([started, deletion.then(() => { throw new Error("Deletion finished before the I/O barrier"); })]);
                try {
                    await expect(a.update(original.id, { ...command(published.editRevision), coverImages: [disposable.url] }, actor.userId)).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
                    expect((await a.findOne(original.id)).editRevision).toBe(published.editRevision);
                    expect((await a.findOneForPublic(original.id, original.language)).content).toContain(image.url);
                } finally { release(); }
                expect((await deletion).deleted).toBe(true);
                await expect(filesA.readKey(disposable.fileKey)).rejects.toThrow("MEDIA_NOT_FOUND");
            } finally {
                registryA.onModuleDestroy(); registryB.onModuleDestroy();
                for (const [key, value] of [["STORAGE_PROVIDER", previous.provider], ["STORAGE_DATA_DIR", previous.directory]]) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
                jest.restoreAllMocks();
            }
        }, 30000);
        it("hard-deletes a never-published draft with schedule history and keeps only its original receipt", async () => {
            const input = draft(), one = await a.create(input, "scheduled-editor");
            const scheduled = await b.updateScheduledTime(one.id, { ...command(one.editRevision), scheduledAt: new Date(Date.now() + 3600000).toISOString() }, "scheduled-editor");
            await a.remove(one.id, command(scheduled.editRevision), "scheduled-editor");
            expect(await second.getRepository(ArticleOperationLogEntity).count({ articleId: one.id })).toBe(0);
            expect(await b.create(input, "scheduled-editor")).toEqual({ ...one, available: false });
            expect(await first.getRepository(ArticleVersionEntity).count({ articleId: one.id })).toBe(0);
        });
        it("replays a racing translation command once, including a chosen slug after its source is deleted", async () => {
            const sourceInput = draft(), source = await a.create(sourceInput, "translator");
            const language = source.language === "en-US" ? "zh-CN" : "en-US";
            await b.create({ ...draft(), language, slug: sourceInput.slug }, "translator");
            const intent = { commandId: randomUUID(), sourceVersionId: source.versionId, language };
            const [one, two] = await Promise.all([a.createTranslation(source.id, intent, "translator"), b.createTranslation(source.id, intent, "translator")]);
            expect(two).toEqual(one);
            expect((await a.findOne(one.id)).slug).toBe(sourceInput.slug + "-" + language.split("-")[0]);
            expect(await first.getRepository(ArticleEntity).count({ translationGroup: source.translationGroup })).toBe(2);
            await a.remove(source.id, command(source.editRevision), "translator");
            expect(await b.createTranslation(source.id, intent, "translator")).toEqual(one);
        });
    });
}
