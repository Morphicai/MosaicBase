import { randomUUID } from "crypto";
import { ArticleService } from "./article.service";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { SiteService } from "../site/site.service";
import { SiteEntity } from "../site/site.entity";
import { storageFixture } from "../oss/test-helpers/storage-fixture";

describe("translation group writes in real content transactions", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>, service: ArticleService, categoryId: number;
    beforeEach(async () => {
        fixture = await storageFixture();
        categoryId = (await fixture.db.getRepository(CategoryEntity).save({ name: "Journal", code: "journal", isBuiltIn: false, sortWeight: 0 })).id;
        const site = new SiteService(fixture.db.getRepository(SiteEntity), fixture.catalog, fixture.tx);
        service = new ArticleService(fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(CategoryEntity), site, fixture.tx, fixture.catalog);
    });
    afterEach(async () => fixture.close());
    const input = (patch: Record<string, unknown> = {}) => ({ commandId: randomUUID(), title: "Post", content: "<p>Body</p>", categoryId, ...patch });
    it("defaults a standalone article to the configured language and its own group", async () => {
        const article = await service.create(input(), "1");
        expect(article.language).toBe("en-US"); expect(article.translationGroup).toHaveLength(36);
    });
    it("joins an explicit group without replacing its original language", async () => {
        const original = await service.create(input(), "1");
        const translated = await service.create(input({ language: "zh-CN", translationGroup: original.translationGroup }), "1");
        expect(translated.translationGroup).toBe(original.translationGroup); expect(translated.language).toBe("zh-CN");
        expect(translated.id).not.toBe(original.id);
    });
    it("rejects duplicate group language and rolls back both article and version", async () => {
        await service.create(input({ language: "en-US", translationGroup: "group-1" }), "1");
        await expect(service.create(input({ language: "en-US", translationGroup: "group-1" }), "1")).rejects.toThrow("ARTICLE_TRANSLATION_LANGUAGE_EXISTS");
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(1);
        expect(await fixture.db.getRepository(ArticleVersionEntity).count()).toBe(1);
    });
    it("rejects undeclared languages without a partial article", async () => {
        await expect(service.create(input({ language: "fr-FR" }), "1")).rejects.toThrow("ARTICLE_LANGUAGE_NOT_ENABLED");
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(0);
    });
    it("scopes slug identity by language", async () => {
        await service.create(input({ slug: "hello-world", language: "zh-CN" }), "1");
        await service.create(input({ slug: "hello-world", language: "en-US" }), "1");
        await expect(service.create(input({ slug: "hello-world", language: "en-US" }), "1")).rejects.toThrow("ARTICLE_SLUG_ALREADY_EXISTS");
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(2);
    });
});
