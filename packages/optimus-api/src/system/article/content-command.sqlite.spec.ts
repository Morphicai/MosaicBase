import { randomUUID } from "crypto";
import { ArticleService } from "./article.service";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteEntity } from "../site/site.entity";
import { SiteService } from "../site/site.service";
import { ContentWriteReceipt } from "./entities/content-write-receipt.entity";
import { storageFixture } from "../oss/test-helpers/storage-fixture";
import { databaseTransaction } from "../../shared/database/transaction";
import { ArticleOperationLogEntity } from "./entities/article-operation-log.entity";

describe("content commands with real SQLite, migration and immutable snapshots", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>, service: ArticleService, categoryId: number;
    beforeEach(async () => {
        fixture = await storageFixture();
        categoryId = (await fixture.db.getRepository(CategoryEntity).save({ name: "Content commands", code: "content-commands", isBuiltIn: false, sortWeight: 0 })).id;
        service = new ArticleService(fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(CategoryEntity),
            new SiteService(fixture.db.getRepository(SiteEntity), fixture.catalog, fixture.tx), fixture.tx, fixture.catalog);
    });
    afterEach(async () => fixture.close());
    const draft = () => ({ commandId: randomUUID(), title: "Original", slug: "command-" + randomUUID().slice(0, 8), categoryId, content: "<p>v1</p>" });
    const command = (revision: number) => ({ commandId: randomUUID(), expectedRevision: revision });

    it("rejects stale save/publication without inserting a version or publishing another editor's work", async () => {
        const one = await service.create(draft(), "editor-a");
        const two = await service.update(one.id, { ...command(one.editRevision), content: "<p>A v2</p>" }, "editor-a");
        await expect(service.update(one.id, { ...command(one.editRevision), content: "<p>stale</p>" }, "editor-b")).rejects.toThrow("CONTENT_REVISION_CONFLICT");
        const three = await service.update(one.id, { ...command(two.editRevision), content: "<p>B v3</p>" }, "editor-b");
        await expect(service.publish(one.id, { ...command(two.editRevision), versionId: two.versionId }, "editor-a")).rejects.toThrow("CONTENT_REVISION_CONFLICT");
        expect((await service.findOne(one.id)).publishedVersionId).toBeNull();
        expect(await fixture.db.getRepository(ArticleVersionEntity).count({ articleId: one.id })).toBe(3);
        const published = await service.publish(one.id, { ...command(three.editRevision), versionId: three.versionId }, "editor-b");
        expect(published.publishedVersionId).toBe(three.versionId);
        expect((await service.findOneForPublic(one.id, one.language)).content).toBe("<p>B v3</p>");
    });
    it("looks up preview by its actual snapshot after another save, and never falls back after removal", async () => {
        const one = await service.create(draft(), "editor-a");
        const two = await service.update(one.id, { ...command(one.editRevision), content: "<p>A v2</p>" }, "editor-a");
        expect((await service.findOneForPublicPreview(one.id, one.versionId, one.language)).content).toBe("<p>v1</p>");
        const removed = await service.removeSnapshot(one.id, one.versionId, command(two.editRevision), "editor-a");
        await expect(service.findOneForPublicPreview(one.id, one.versionId, one.language)).rejects.toThrow("CONTENT_VERSION_REMOVED");
        expect((await service.findOne(one.id)).editRevision).toBe(removed.editRevision);
    });
    it("replays the original committed acknowledgement after later writes, without returning the later version", async () => {
        const input = draft(), one = await service.create(input, "editor-a");
        const save = { ...command(one.editRevision), content: "<p>A v2</p>" }, two = await service.update(one.id, save, "editor-a");
        await service.update(one.id, { ...command(two.editRevision), content: "<p>B v3</p>" }, "editor-b");
        expect(await service.update(one.id, save, "editor-a")).toEqual(two);
        expect(await fixture.db.getRepository(ArticleVersionEntity).count({ articleId: one.id })).toBe(3);
        await expect(service.update(one.id, { ...save, content: "<p>different</p>" }, "editor-a")).rejects.toThrow("CONTENT_COMMAND_CONFLICT");
        expect(await fixture.db.getRepository(ContentWriteReceipt).count()).toBe(3);
    });
    it("never reconstructs a deleted article when its successful create command is repeated", async () => {
        const input = draft(), one = await service.create(input, "editor-a");
        await service.remove(one.id, command(one.editRevision), "editor-a");
        expect(await service.create(input, "editor-a")).toEqual({ ...one, available: false });
        expect(await fixture.db.getRepository(ArticleEntity).findOne(one.id)).toBeUndefined();
    });
    it("restores into a new snapshot, checks version ownership and keeps historical bytes unchanged", async () => {
        const one = await service.create(draft(), "editor-a"), other = await service.create(draft(), "editor-b");
        const two = await service.update(one.id, { ...command(one.editRevision), content: "<p>v2</p>" }, "editor-a");
        await expect(service.restoreSnapshot(one.id, other.versionId, command(two.editRevision), "editor-a")).rejects.toThrow("CONTENT_VERSION_NOT_FOUND");
        const restored = await service.restoreSnapshot(one.id, one.versionId, command(two.editRevision), "editor-a");
        expect(restored.versionId).not.toBe(one.versionId);
        expect((await service.findOne(one.id)).currentVersion.content).toBe("<p>v1</p>");
        expect((await fixture.db.getRepository(ArticleVersionEntity).findOne(one.versionId)).content).toBe("<p>v1</p>");
    });
    it("two concurrent editors on one handle cannot both commit the same revision", async () => {
        const one = await service.create(draft(), "editor-a");
        const results = await Promise.allSettled([service.update(one.id, { ...command(one.editRevision), content: "<p>A</p>" }, "editor-a"), service.update(one.id, { ...command(one.editRevision), content: "<p>B</p>" }, "editor-b")]);
        expect(results.filter(item => item.status === "fulfilled")).toHaveLength(1);
        expect(await fixture.db.getRepository(ArticleVersionEntity).count({ articleId: one.id })).toBe(2);
    });
    it("does not accept missing command ids or revisions in direct service calls", async () => {
        await expect(service.create({ ...draft(), commandId: undefined }, "editor-a")).rejects.toThrow("CONTENT_COMMAND_REQUIRED");
        const one = await service.create(draft(), "editor-a");
        await expect(service.update(one.id, { commandId: randomUUID() } as any, "editor-a")).rejects.toThrow("CONTENT_REVISION_REQUIRED");
    });
    it("keeps successful schedule history atomic and does not log duplicate retries as new changes", async () => {
        const one = await service.create(draft(), "editor-a");
        const input = { ...command(one.editRevision), scheduledAt: new Date(Date.now() + 3600000).toISOString() };
        const scheduled = await service.updateScheduledTime(one.id, input, "editor-a");
        expect(await service.updateScheduledTime(one.id, input, "editor-a")).toEqual(scheduled);
        const history = await fixture.db.getRepository(ArticleOperationLogEntity).find({ articleId: one.id });
        expect(history).toHaveLength(1); expect(history[0].operationType).toBe("schedule_publish");
        const cancelled = await service.updateScheduledTime(one.id, { ...command(scheduled.editRevision), scheduledAt: null }, "editor-a");
        expect((await service.findOne(one.id)).scheduledAt).toBeNull();
        expect(cancelled.editRevision).toBe(scheduled.editRevision + 1);
        await service.remove(one.id, command(cancelled.editRevision), "editor-a");
        expect(await fixture.db.getRepository(ArticleOperationLogEntity).count({ articleId: one.id })).toBe(0);
    });
    it("coordinates another module's transaction on the same SQLite handle without nesting or rolling back saved content", async () => {
        const validate = fixture.catalog.validateContentReferences.bind(fixture.catalog);
        let entered: () => void, release: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
        jest.spyOn(fixture.catalog, "validateContentReferences").mockImplementationOnce(async (...args) => { await validate(...args); entered(); await barrier; });
        const saved = service.create(draft(), "editor-a");
        await started;
        const other = databaseTransaction(fixture.db.manager, async manager => {
            await manager.insert(CategoryEntity, { name: "Rollback", code: "must-rollback", isBuiltIn: false, sortWeight: 0 });
            throw new Error("OTHER_MODULE_FAILED");
        }).catch(error => error);
        release();
        const result = await saved;
        expect((await other).message).toBe("OTHER_MODULE_FAILED");
        expect((await service.findOne(result.id)).currentVersion.content).toBe("<p>v1</p>");
        expect(await fixture.db.getRepository(CategoryEntity).count({ code: "must-rollback" })).toBe(0);
    });
    it("creates a translation as one stable intent, including slug fallback and replay after source/target removal", async () => {
        const input = draft(), source = await service.create(input, "editor-a");
        const language = source.language === "en-US" ? "zh-CN" : "en-US";
        const blocker = await service.create({ ...draft(), slug: input.slug, language }, "editor-a");
        const newer = await service.update(source.id, { ...command(source.editRevision), content: "<p>new source</p>" }, "editor-a");
        const intent = { commandId: randomUUID(), sourceVersionId: source.versionId, language };
        const translated = await service.createTranslation(source.id, intent, "editor-a");
        const detail = await service.findOne(translated.id);
        expect(detail.slug).toBe(input.slug + "-" + language.split("-")[0]);
        expect(detail.currentVersion.content).toBe("<p>v1</p>");
        expect(translated.translationGroup).toBe(source.translationGroup);
        expect((await service.findOne(source.id)).editRevision).toBe(newer.editRevision);
        await service.remove(blocker.id, command(blocker.editRevision), "editor-a");
        await service.remove(source.id, command(newer.editRevision), "editor-a");
        expect(await service.createTranslation(source.id, intent, "editor-a")).toEqual(translated);
        await expect(service.createTranslation(source.id, intent, "editor-b")).rejects.toThrow("ARTICLE_NOT_FOUND");
        await service.remove(translated.id, command(translated.editRevision), "editor-a");
        expect(await service.createTranslation(source.id, intent, "editor-a")).toEqual({ ...translated, available: false });
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(0);
    });
    it("rejects foreign source versions and disabled translation languages without a partial target", async () => {
        const source = await service.create(draft(), "editor-a"), other = await service.create(draft(), "editor-a");
        await expect(service.createTranslation(source.id, { commandId: randomUUID(), sourceVersionId: other.versionId, language: "zh-CN" }, "editor-a")).rejects.toThrow("CONTENT_VERSION_NOT_FOUND");
        await expect(service.createTranslation(source.id, { commandId: randomUUID(), sourceVersionId: source.versionId, language: "fr-FR" }, "editor-a")).rejects.toThrow("ARTICLE_LANGUAGE_NOT_ENABLED");
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(2);
        expect((await service.findOne(source.id)).editRevision).toBe(source.editRevision);
    });
});
