import { randomBytes, randomUUID } from "crypto";
import { SiteService } from "./site.service";
import { SiteEntity } from "./site.entity";
import { storageFixture, imageFile } from "../oss/test-helpers/storage-fixture";
import { ArticleService } from "../article/article.service";
import { ArticleEntity } from "../article/entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { issueConfigurationConfirmation, configurationDigest } from "../../shared/utils/configuration-confirmation";
import { publicFileUrl } from "../oss/file-key";

describe("site management baseline and actual language impact with real SQLite", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>, site: SiteService, articles: ArticleService, categoryId: number;
    const oldSecret = process.env.MOSAIC_PREVIEW_SECRET;
    beforeAll(() => { process.env.MOSAIC_PREVIEW_SECRET = randomBytes(32).toString("hex"); });
    afterAll(() => { if (oldSecret === undefined) delete process.env.MOSAIC_PREVIEW_SECRET; else process.env.MOSAIC_PREVIEW_SECRET = oldSecret; });
    beforeEach(async () => {
        fixture = await storageFixture();
        site = new SiteService(fixture.db.getRepository(SiteEntity), fixture.catalog, fixture.tx);
        articles = new ArticleService(fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(CategoryEntity), site, fixture.tx, fixture.catalog);
        categoryId = (await fixture.db.getRepository(CategoryEntity).save({ name: "Site impact", code: "site-impact", isBuiltIn: false, sortWeight: 0 })).id;
    });
    afterEach(async () => fixture.close());
    const publish = async (language = "en-US") => {
        const article = await articles.create({ commandId: randomUUID(), title: "Site impact", slug: "impact-" + randomUUID(), categoryId, language, content: "<p>Retained content</p>" }, "operator");
        return articles.publish(article.id, { commandId: randomUUID(), expectedRevision: article.editRevision, versionId: article.versionId }, "operator");
    };
    const disableEnglish = (config: Awaited<ReturnType<SiteService["get"]>>) => ({ ...config, defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN"], copy: { "zh-CN": config.copy["zh-CN"] } });

    it("requires an explicit baseline, preserves another brand update and keeps the public SDK shape", async () => {
        const initial = await site.getManaged(); expect(initial.revision).toBe(0);
        await expect(site.update(initial.config, "operator")).rejects.toThrow("SITE_INPUT_INVALID");
        const one = await site.update({ config: initial.config, expectedRevision: 0 }, "operator");
        const changed = { ...one.config, copy: { ...one.config.copy, "en-US": { ...one.config.copy["en-US"], name: "Operator A brand" } } };
        const two = await site.update({ config: changed, expectedRevision: one.revision }, "operator-a");
        await expect(site.update({ config: one.config, expectedRevision: one.revision }, "operator-b")).rejects.toThrow("SITE_REVISION_CONFLICT");
        expect((await site.getManaged()).revision).toBe(two.revision); expect((await site.getResolved("en-US")).name).toBe("Operator A brand");
        const publicConfig = await site.getResolved("en-US"); expect((publicConfig as any).revision).toBeUndefined(); expect((publicConfig as any).config).toBeUndefined();
    });
    it("counts only actually published articles and refuses a confirmation after that count changes", async () => {
        const initial = await site.getManaged(), stored = await site.update({ config: initial.config, expectedRevision: initial.revision }, "operator");
        const first = await publish();
        await fixture.db.getRepository(ArticleEntity).save({ language: "en-US", translationGroup: randomUUID(), slug: "not-public", status: "published", categoryId, userId: "operator" });
        const config = disableEnglish(stored.config), input = { config, expectedRevision: stored.revision };
        const preview = await site.previewLanguageImpact(input, "operator");
        expect(preview.impact.affectedArticles).toBe(1); expect(preview.impact.affectedLanguages[0]).toMatchObject({ language: "en-US", publishedArticles: 1, pathPrefix: "/en-US/" });
        expect(preview.impact.removedCopyLanguages).toEqual(["en-US"]);
        await expect(site.update(input, "operator")).rejects.toThrow("SITE_LANGUAGE_CONFIRMATION_REQUIRED");
        await publish();
        await expect(site.update({ ...input, confirmation: preview.confirmation }, "operator")).rejects.toThrow("SITE_LANGUAGE_IMPACT_CHANGED");
        expect((await site.getManaged()).revision).toBe(stored.revision);
        expect((await articles.findOneForPublic(first.id, "en-US")).content).toBe("<p>Retained content</p>");
    });
    it("binds operator/candidate/purpose and restores retained article access only after re-enabling the language", async () => {
        const stored = await site.getManaged(), article = await publish();
        const input = { config: disableEnglish(stored.config), expectedRevision: stored.revision }, preview = await site.previewLanguageImpact(input, "operator-a");
        await expect(site.update({ ...input, confirmation: preview.confirmation }, "operator-b")).rejects.toThrow("CONFIGURATION_CONFIRMATION_ACTOR_MISMATCH");
        const wrongPurpose = issueConfigurationConfirmation({ aud: "i18n-import-preview", actorId: "operator-a", revision: stored.revision, inputDigest: configurationDigest(input.config), effectDigest: preview.impactDigest, namespace: "portal", mode: "replace" });
        await expect(site.update({ ...input, confirmation: wrongPurpose }, "operator-a")).rejects.toThrow("CONFIGURATION_CONFIRMATION_INVALID");
        await expect(site.update({ ...input, config: { ...input.config, logoUrl: "https://image.example.test/changed.png" }, confirmation: preview.confirmation }, "operator-a")).rejects.toThrow("SITE_LANGUAGE_IMPACT_CHANGED");
        const changed = await site.update({ ...input, confirmation: preview.confirmation }, "operator-a");
        await expect(site.getResolved("en-US")).rejects.toThrow("not enabled");
        expect(await fixture.db.getRepository(ArticleEntity).count({ id: article.id })).toBe(1);
        await site.update({ config: stored.config, expectedRevision: changed.revision }, "operator-a");
        expect((await articles.findOneForPublic(article.id, "en-US")).content).toBe("<p>Retained content</p>");
    });
    it("also discloses removal of site-language copy when there are no articles", async () => {
        const stored = await site.getManaged(), input = { config: disableEnglish(stored.config), expectedRevision: stored.revision };
        const preview = await site.previewLanguageImpact(input, "operator");
        expect(preview.impact.affectedArticles).toBe(0); expect(preview.impact.removedCopyLanguages).toEqual(["en-US"]); expect(preview.impact.requiresConfirmation).toBe(true);
        await expect(site.update(input, "operator")).rejects.toThrow("SITE_LANGUAGE_CONFIRMATION_REQUIRED");
        expect((await site.update({ ...input, confirmation: preview.confirmation }, "operator")).config.enabledLanguages).toEqual(["zh-CN"]);
    });
    it("rejects an expired confirmation and permits a fresh preview without losing the candidate", async () => {
        const state = await site.getManaged(), input = {config:disableEnglish(state.config),expectedRevision:state.revision};
        const preview = await site.previewLanguageImpact(input,"operator"), now = Date.now();
        const clock = jest.spyOn(Date,"now").mockReturnValue(now + 16*60*1000);
        try { await expect(site.update({...input,confirmation:preview.confirmation},"operator")).rejects.toThrow("CONFIGURATION_CONFIRMATION_EXPIRED"); }
        finally { clock.mockRestore(); }
        expect((await site.getManaged()).revision).toBe(state.revision);
        const fresh = await site.previewLanguageImpact(input,"operator");
        expect((await site.update({...input,confirmation:fresh.confirmation},"operator")).config.enabledLanguages).toEqual(["zh-CN"]);
    });
    it("keeps private media failures atomic with the site revision", async () => {
        const actor = { kind: "admin" as const, userId: "operator", account: "operator" };
        const privateImage = await fixture.files.upload(imageFile(), { uploadId: randomUUID(), purpose: "site-brand", business: "site-test", accessType: "private" }, actor);
        const initial = await site.getManaged();
        await expect(site.update({ config: { ...initial.config, logoUrl: publicFileUrl(privateImage.fileKey) }, expectedRevision: initial.revision }, actor.userId)).rejects.toThrow("PUBLIC_READY_MEDIA_REQUIRED");
        expect((await site.getManaged()).revision).toBe(initial.revision);
    });
});
