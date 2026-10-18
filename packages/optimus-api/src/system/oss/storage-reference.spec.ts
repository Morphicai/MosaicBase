import { randomUUID } from "crypto";
import { storageFixture, imageFile, streamBytes } from "./test-helpers/storage-fixture";
import { ArticleService } from "../article/article.service";
import { ArticleVersionService } from "../article-version/article-version.service";
import { ArticleEntity } from "../article/entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteService } from "../site/site.service";
import { SiteEntity } from "../site/site.entity";
import { VersionDiffService } from "../article-version/services/version-diff.service";
import { OssEntity } from "./oss.entity";
import { publicFileUrl } from "./file-key";

const actor = { kind: "admin" as const, userId: "1", account: "admin" };
const upload = () => ({ uploadId: randomUUID(), purpose: "media" as const, business: "test", accessType: "public" as const });
describe("managed references and deletion share the same database admission gate", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>, articles: ArticleService, versions: ArticleVersionService, site: SiteService, categoryId: number;
    beforeEach(async () => {
        fixture = await storageFixture();
        site = new SiteService(fixture.db.getRepository(SiteEntity), fixture.catalog, fixture.tx);
        articles = new ArticleService(fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(CategoryEntity), fixture.db, {} as any, site, fixture.tx, fixture.catalog);
        versions = new ArticleVersionService(fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(CategoryEntity), fixture.db, new VersionDiffService(), fixture.tx, fixture.catalog);
        categoryId = (await fixture.db.getRepository(CategoryEntity).save({ name: "Reference test", code: "reference-test", isBuiltIn: false, sortWeight: 0 })).id;
    });
    afterEach(async () => { jest.restoreAllMocks(); await fixture.close(); });
    const draft = (content: string) => ({ title: "Reference test", slug: "reference-" + randomUUID().slice(0, 8), categoryId, content });
    function holdDeletion() {
        let entered: () => void, release: () => void, first = true;
        const started = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; }), acquire = fixture.registry.acquire.bind(fixture.registry);
        jest.spyOn(fixture.registry, "acquire").mockImplementation(async (connection, revision, kind) => {
            const lease = await acquire(connection, revision, kind);
            return { ...lease, driver: { put: lease.driver.put.bind(lease.driver), head: lease.driver.head.bind(lease.driver), getStream: lease.driver.getStream.bind(lease.driver), delete: async input => { if (first) { first = false; entered(); await barrier; } await lease.driver.delete(input); } } };
        });
        return { started, release: () => release() };
    }
    it("rejects new article and site references after delete admission while remote deletion is still pending", async () => {
        const media = await fixture.files.upload(imageFile(), upload(), actor), held = holdDeletion();
        const deletion = fixture.files.delete(media.id, actor);
        await held.started;
        try {
            await expect(articles.create(draft(`<p><img src="${media.url}" /></p>`), "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            await expect(site.update({ ...await site.get(), logoUrl: media.url }, "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            // Remote I/O holds no database transaction: an unrelated article remains writable.
            const unrelated = await articles.create(draft("<p>No managed media</p>"), "1");
            expect(unrelated.currentVersion.content).toBe("<p>No managed media</p>");
        } finally { held.release(); }
        expect((await deletion).deleted).toBe(true);
        expect(await fixture.db.getRepository(OssEntity).count()).toBe(0);
    });
    it("keeps a committed reference when creation wins the race and rejects the waiting deletion", async () => {
        const media = await fixture.files.upload(imageFile(), upload(), actor), validate = fixture.catalog.validateContentReferences.bind(fixture.catalog);
        let entered: () => void, release: () => void;
        const started = new Promise<void>(resolve => { entered = resolve; }), barrier = new Promise<void>(resolve => { release = resolve; });
        jest.spyOn(fixture.catalog, "validateContentReferences").mockImplementationOnce(async (...args) => { await validate(...args); entered(); await barrier; });
        const article = articles.create(draft(`<p><img src="${media.url}" /></p>`), "1");
        await started;
        const deletion = fixture.files.delete(media.id, actor).then(value => value, error => error);
        release(); await article;
        expect((await deletion).getStatus()).toBe(409);
        expect(await streamBytes(await fixture.files.readKey(media.fileKey))).toEqual(imageFile().buffer);
    });
    it("applies the same reference check to new versions, draft edits and article cover changes", async () => {
        const article = await articles.create(draft("<p>Initial</p>"), "1"), media = await fixture.files.upload(imageFile(), upload(), actor), held = holdDeletion();
        const deletion = fixture.files.delete(media.id, actor); await held.started;
        try {
            await expect(versions.create(article.id, { title: "Next", summary: "Next", content: `<img src="${media.url}" />` }, "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            await expect(versions.update(article.currentVersionId, { content: `<img src="${media.url}" />` })).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            await expect(articles.update(article.id, { coverImages: [media.url] }, "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
            expect(await fixture.db.getRepository(ArticleVersionEntity).count({ articleId: article.id })).toBe(1);
        } finally { held.release(); }
        expect((await deletion).deleted).toBe(true);
    });
    it("rejects private/unregistered platform images but continues to allow external image URLs", async () => {
        const media = await fixture.files.upload(imageFile(), { ...upload(), accessType: "private" }, actor);
        await expect(articles.create(draft(`<img src="${publicFileUrl(media.fileKey)}" />`), "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
        await expect(articles.create(draft('<img src="/api/proxy/file/unknown" />'), "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
        const external = await articles.create(draft('<img src="https://images.example.test/cover.png" />'), "1");
        expect(external.currentVersion.content).toContain("images.example.test/cover.png");
    });
    it("treats escaped code examples as text and validates absolute platform image URLs", async () => {
        const example = await articles.create(draft('<pre><code>&lt;img src="/api/proxy/file/example-key" /&gt;</code></pre>'), "1");
        expect(example.currentVersion.content).toContain("example-key");
        const media = await fixture.files.upload(imageFile(), { ...upload(), accessType: "private" }, actor);
        await expect(articles.create(draft(`<img src="https://site.example${publicFileUrl(media.fileKey)}" />`), "1")).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
        const publicImage = await fixture.files.upload(imageFile(), upload(), actor);
        await articles.create(draft(`<pre><code>&lt;img src="${publicImage.url}" /&gt;</code></pre>`), "1");
        expect((await fixture.files.delete(publicImage.id, actor)).deleted).toBe(true);
    });
});
