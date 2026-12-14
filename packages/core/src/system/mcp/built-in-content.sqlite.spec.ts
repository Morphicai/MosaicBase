import { randomBytes, randomUUID } from "node:crypto";
import { BuiltInContentService } from "./built-in-content.service";
import { ArticleService } from "../article/article.service";
import { CategoryService } from "../category/category.service";
import { SiteService } from "../site/site.service";
import { SiteMenuService } from "../site/site-menu.module";
import { SiteMenuEntity } from "../site/site-menu.entity";
import type { ServiceRegistryService } from "../service-ops/service-registry.service";
import type { PublicTextService } from "../i18n/public-text.service";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { SiteEntity } from "../site/site.entity";
import { storageFixture } from "../oss/test-helpers/storage-fixture";
import { MCP_SCOPES } from "../oauth/oauth.service";
import { validateDefinition } from "../managed-content/managed-content.definition";

const admin = { scopes: [...MCP_SCOPES], user: { id: "operator", perms: ["*"] } };

describe("built-in content providers with real SQLite services", () => {
    let fixture: Awaited<ReturnType<typeof storageFixture>>;
    let service: BuiltInContentService;
    let articles: ArticleService;
    let site: SiteService;
    let menu: SiteMenuService;
    let parentId: number;
    let childId: number;
    const oldSecret = process.env.MOSAIC_PREVIEW_SECRET;

    beforeAll(() => { process.env.MOSAIC_PREVIEW_SECRET = randomBytes(32).toString("hex"); });
    afterAll(() => { if (oldSecret === undefined) delete process.env.MOSAIC_PREVIEW_SECRET; else process.env.MOSAIC_PREVIEW_SECRET = oldSecret; });

    beforeEach(async () => {
        fixture = await storageFixture();
        site = new SiteService(fixture.db.getRepository(SiteEntity), fixture.catalog, fixture.tx);
        articles = new ArticleService(fixture.db.getRepository(ArticleEntity), fixture.db.getRepository(ArticleVersionEntity), fixture.db.getRepository(CategoryEntity), site, fixture.tx, fixture.catalog);
        const categories = new CategoryService(fixture.db.getRepository(CategoryEntity));
        const publicRoutes = { listZoneRoutes: async () => [
            { key: "zone-content-blog-plain", pathPattern: "/blog/*", menuTitle: "Blog", sortOrder: 100 },
        ] } as Pick<ServiceRegistryService, "listZoneRoutes">;
        const publicText: Pick<PublicTextService, "resolve"> = { resolve: async values => values.map(() => null) };
        menu = new SiteMenuService(fixture.db.getRepository(SiteMenuEntity), publicRoutes as ServiceRegistryService, publicText as PublicTextService);
        service = new BuiltInContentService(articles, categories, site, menu, { get: () => "integration-only-cursor-secret" } as any);
        const parent = await fixture.db.getRepository(CategoryEntity).save({ name: "Morphix", code: "morphix", isBuiltIn: false, sortWeight: 20 });
        parentId = parent.id;
        const child = await fixture.db.getRepository(CategoryEntity).save({
            name: "产品", code: "morphix-product", parentId, isBuiltIn: false, sortWeight: 10,
            translations: { "en-US": { name: "Product" } },
        });
        childId = child.id;
    });
    afterEach(async () => fixture.close());

    it("discovers categories through generic reads with bound opaque pagination", async () => {
        const first = await service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 1 }, admin) as any;
        expect(first.items).toHaveLength(1);
        expect(first.nextCursor).toBeTruthy();
        const second = await service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 1, cursor: first.nextCursor }, admin) as any;
        expect(second.items).toHaveLength(1);
        expect(second.items[0].recordKey).not.toBe(first.items[0].recordKey);
        expect(second.nextCursor).toBeNull();
        const all = await service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 20 }, admin) as any;
        expect(all.items.map((item: any) => item.native.id).sort()).toEqual([parentId, childId].sort());
        const child = await service.getRecord("builtin.blog.category", String(childId), admin) as any;
        expect(child.native.translations["en-US"].name).toBe("Product");
        await expect(service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 1, cursor: first.nextCursor, input: { unexpected: true } }, admin)).rejects.toThrow("输入契约校验失败");
        await expect(service.listRecords({ modelKey: "builtin.blog.category", state: "visible", limit: 1, cursor: first.nextCursor }, admin)).rejects.toThrow("CONTENT_CURSOR_INVALID");
        await expect(service.listRecords({ modelKey: "builtin.blog.article", state: "all", limit: 1, cursor: first.nextCursor }, admin)).rejects.toThrow("CONTENT_CURSOR_INVALID");
        const [body, signature] = first.nextCursor.split(".");
        const forged = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
        forged.page = 99;
        const tampered = `${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${signature}`;
        await expect(service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 1, cursor: tampered }, admin)).rejects.toThrow("CONTENT_CURSOR_INVALID");
        await expect(service.listRecords({ modelKey: "builtin.blog.category", state: "all", limit: 1, cursor: "x".repeat(2049) }, admin)).rejects.toThrow("CONTENT_CURSOR_INVALID");
        await expect(service.createRecord({ modelKey: "builtin.blog.category", input: {} }, admin)).rejects.toThrow(expect.objectContaining({ response: expect.objectContaining({ failureCode: "CONTENT_CAPABILITY_UNSUPPORTED" }) }));
    });

    it("creates, revises, lists, publishes and archives real bilingual articles through generic calls", async () => {
        const translationGroup = randomUUID();
        const base = { categoryId: childId, translationGroup, slug: "morphix-workspace" };
        const zh = await service.createRecord({ modelKey: "builtin.blog.article", input: {
            ...base, commandId: randomUUID(), language: "zh-CN", title: "Morphix 工作台", content: "<p>中文正文</p><script>alert(1)</script>",
        } }, admin) as any;
        const en = await service.createRecord({ modelKey: "builtin.blog.article", input: {
            ...base, commandId: randomUUID(), language: "en-US", title: "Morphix workspace", content: "<p>English body</p>",
        } }, admin) as any;
        expect(zh.recordKey).not.toBe(en.recordKey);
        expect(zh.native.translationGroup).toBe(en.native.translationGroup);
        const read = await service.getRecord("builtin.blog.article", zh.recordKey, admin) as any;
        expect(read.native.currentVersion.content).toBe("<p>中文正文</p>");
        expect(read.native.currentVersion.content).not.toContain("script");

        const updated = await service.updateRecord({ modelKey: "builtin.blog.article", recordKey: zh.recordKey, input: {
            commandId: randomUUID(), expectedRevision: zh.revision, summary: "真实修订", title: "Morphix 工作台（修订）",
        } }, admin) as any;
        expect(updated.revision).toBeGreaterThan(zh.revision);
        await expect(service.updateRecord({ modelKey: "builtin.blog.article", recordKey: zh.recordKey, input: {
            commandId: randomUUID(), expectedRevision: zh.revision, content: "<p>stale</p>",
        } }, admin)).rejects.toThrow("CONTENT_REVISION_CONFLICT");

        const drafts = await service.listRecords({ modelKey: "builtin.blog.article", state: "hidden", locale: "zh-CN", limit: 1 }, admin) as any;
        expect(drafts.total).toBe(1);
        const group = await service.listRecords({ modelKey: "builtin.blog.article", state: "all", input: { translationGroup }, limit: 10 }, admin) as any;
        expect(group.total).toBe(2);
        expect(drafts.items[0].native.currentVersion.title).toContain("修订");
        const allPage1 = await service.listRecords({ modelKey: "builtin.blog.article", state: "all", limit: 1 }, admin) as any;
        const page2 = await service.listRecords({ modelKey: "builtin.blog.article", state: "all", limit: 1, cursor: allPage1.nextCursor }, admin) as any;
        expect(page2.items).toHaveLength(1);
        await expect(service.listRecords({ modelKey: "builtin.blog.article", state: "all", locale: "en-US", limit: 1, cursor: drafts.nextCursor }, admin)).rejects.toThrow("CONTENT_CURSOR_INVALID");

        const published = await service.executeAction({ modelKey: "builtin.blog.article", recordKey: zh.recordKey, action: "publish", input: {
            commandId: randomUUID(), expectedRevision: updated.revision, versionId: updated.native.versionId,
        } }, admin) as any;
        expect(published.visible).toBe(true);
        expect((await articles.findOneForPublic(Number(zh.recordKey), "zh-CN")).content).toBe("<p>中文正文</p>");
        const archived = await service.deleteRecord({ modelKey: "builtin.blog.article", recordKey: zh.recordKey, expectedRevision: published.revision, commandId: randomUUID() }, admin) as any;
        expect(archived.archived).toBe(true);
        expect(en.visible).toBe(false);
    });

    it("updates real site config and binds language confirmation without saving previews", async () => {
        const initial = await service.getRecord("builtin.site.config", "_singleton", admin) as any;
        const projected = (service as any).siteRecord({ config: { public: true }, revision: 7, extensions: { internal: true }, metadataReferences: { internal: true } });
        expect(projected.native).toEqual({ config: { public: true }, revision: 7 });
        expect(projected.native).not.toHaveProperty("extensions");
        expect(projected.native).not.toHaveProperty("metadataReferences");
        const changed = {
            ...initial.native.config,
            copy: {
                ...initial.native.config.copy,
                "en-US": { ...initial.native.config.copy["en-US"], name: "Morphix", description: "AI workspace" },
                "zh-CN": { ...initial.native.config.copy["zh-CN"], name: "Morphix", description: "AI 工作台" },
            },
        };
        const updated = await service.updateRecord({ modelKey: "builtin.site.config", recordKey: "_singleton", input: {
            config: changed, expectedRevision: initial.revision,
        } }, admin) as any;
        expect(updated.native.config.copy["zh-CN"].description).toBe("AI 工作台");
        expect((await site.getResolved("zh-CN")).name).toBe("Morphix");
        await expect(service.updateRecord({ modelKey: "builtin.site.config", recordKey: "_singleton", input: {
            config: initial.native.config, expectedRevision: initial.revision,
        } }, admin)).rejects.toThrow("SITE_REVISION_CONFLICT");

        const candidate = { ...updated.native.config, defaultLanguage: "zh-CN", enabledLanguages: ["zh-CN"], copy: { "zh-CN": updated.native.config.copy["zh-CN"] } };
        const input = { config: candidate, expectedRevision: updated.revision };
        const preview = await service.executeAction({ modelKey: "builtin.site.config", recordKey: "_singleton", action: "preview-language-impact", input }, admin) as any;
        expect(preview.native.impact.requiresConfirmation).toBe(true);
        expect(preview.native.confirmation).toBeTruthy();
        expect((await service.getRecord("builtin.site.config", "_singleton", admin) as any).revision).toBe(updated.revision);
        await expect(service.updateRecord({ modelKey: "builtin.site.config", recordKey: "_singleton", input }, admin)).rejects.toThrow("SITE_LANGUAGE_CONFIRMATION_REQUIRED");
        const confirmed = await service.updateRecord({ modelKey: "builtin.site.config", recordKey: "_singleton", input: { ...input, confirmation: preview.native.confirmation } }, admin) as any;
        expect(confirmed.native.config.enabledLanguages).toEqual(["zh-CN"]);
        await expect(service.executeAction({ modelKey: "builtin.blog.category", recordKey: String(childId), action: "publish", input: {} }, admin)).rejects.toThrow(expect.objectContaining({ response: expect.objectContaining({ failureCode: "CONTENT_CAPABILITY_UNSUPPORTED" }) }));
    });

    it("shares a revisioned site menu between MCP and public rendering", async () => {
        const modelKey = "builtin.site.navigation";
        const recordKey = "_singleton";
        expect(await service.getRecord(modelKey, recordKey, admin)).toMatchObject({
            recordKey, revision: 0, native: { items: null, defaults: [{ pathPattern: "/blog/*" }] },
        });
        const items = [{ href: "/blog", label: "Blog" }, { href: "/marketing", label: "Mosaic Base" }];
        const update = (expectedRevision: number, selected = items) => service.updateRecord({
            modelKey, recordKey, input: { expectedRevision, items: selected },
        }, admin);
        await expect(update(0, [{ label: "Unsafe", href: "//example.com" }])).rejects.toThrow("INVALID_SITE_MENU");
        await expect(update(0)).resolves.toMatchObject({ recordKey, revision: 1, native: { items } });
        expect(await menu.getPublic("en-US")).toEqual(items);
        expect(await menu.getManaged()).toEqual({ revision: 1, items });
        await expect(update(0, [])).rejects.toThrow("SITE_MENU_CHANGED");
        await expect(update(1, [])).resolves.toMatchObject({ revision: 2, native: { items: [] } });
        expect(await menu.getPublic()).toEqual([]);
    });

    it("rejects built-in namespaces at managed model definition boundaries", () => {
        expect(() => validateDefinition({
            kind: "multiple", modelKey: "builtin.blog.article", label: { "en-US": "Collision" },
            fields: [{ key: "title", type: "text", label: { "en-US": "Title" } }],
        }, { defaultLanguage: "en-US", enabledLanguages: ["en-US"] })).toThrow("modelKey");
    });

    it("rejects invalid native DTO input before creating content", async () => {
        await expect(service.createRecord({ modelKey: "builtin.blog.article", input: {
            commandId: "not-a-uuid", title: "Invalid", content: "<p>invalid</p>", categoryId: childId,
        } }, admin)).rejects.toThrow();
        await expect(service.updateRecord({ modelKey: "builtin.site.config", recordKey: "_singleton", input: {
            config: { ...(await site.getManaged()).config, secretKey: "must-not-pass" }, expectedRevision: 0,
        } }, admin)).rejects.toThrow();
        expect(await fixture.db.getRepository(ArticleEntity).count()).toBe(0);
    });
});
