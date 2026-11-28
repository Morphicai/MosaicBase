import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from "@nestjs/common";
import { canonicalLanguageTag, SiteConfig } from "@mosaic-base/site-contract";
import { createHash, randomUUID } from "node:crypto";
import { CategoryContentStore, lockArticleCatalog } from "../category/category-content.store";
import type { ContentTransaction } from "../content-engine/content-engine.service";
import { FileCatalog } from "../oss/file-catalog.service";
import { SiteService } from "../site/site.service";
import { ARTICLE_COLLECTION, ARTICLE_OPERATIONS_COLLECTION, ARTICLE_RECEIPTS_COLLECTION, ARTICLE_STATE_COLLECTION } from "./article-content-model";
import { articleLanguage, projectedCategory } from "./article-content.reads";
import { articleEntity, ArticleContentStore, ArticleSnapshot, ArticleState, NativeArticle, NativeArticleVersion, nativeCollectionOptions } from "./article-content.store";
import { ContentMutationDto, PublishContentDto } from "./dto/content-command.dto";
import { CreateArticleDto } from "./dto/create-article.dto";
import { CreateTranslationDto } from "./dto/create-translation.dto";
import { UpdateArticleDto } from "./dto/update-article.dto";
import { ContentWriteResult } from "./entities/content-write-receipt.entity";
import { ArticleHttpCode } from "./enums/article-http-code.enum";
import { articleMediaUrls, cleanArticleHtml, cleanCoverImages } from "./utils/content-safety";
import { validateSlugFormat } from "./utils/slug-generator";
import { applySystemExtensions, ARTICLE_MODEL_KEY, systemExtensionFields, type ExtensionState } from "../content-engine/system-content-models";

import { PromotionService } from "../promotion/promotion.service";
import { MetadataService } from "../metadata/metadata.service";
import { articleReferenceConsumer, articleReferencePlan, articleReferences, directCoverImageUrls } from "./article-field-references";

interface ArticleReceipt { fingerprint: string; result: ContentWriteResult }
interface Context { req: ContentTransaction; site: SiteConfig; extensionSchema: ExtensionState }
interface ArticleContext extends Context { doc: NativeArticle; state: ArticleState }

const receiptLifetime = 24 * 60 * 60 * 1000;
const commandUuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const snapshotMissing = () => new NotFoundException("CONTENT_VERSION_NOT_FOUND");
const protectedVersion = () => new ConflictException("CONTENT_VERSION_REFERENCED");

function stableInput(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(stableInput);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).filter(([key, entry]) => key !== "commandId" && entry !== undefined)
        .sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, entry]) => [key, stableInput(entry)]));
}

function schedule(value?: string | null): string | null {
    if (!value) return null;
    const time = new Date(value);
    if (!Number.isFinite(time.getTime())) throw new BadRequestException({ code: ArticleHttpCode.INVALID_SCHEDULED_TIME, message: "预定发布时间格式无效" });
    if (time <= new Date()) throw new BadRequestException({ code: ArticleHttpCode.SCHEDULED_TIME_IN_PAST, message: "预定发布时间必须晚于当前时间" });
    return time.toISOString();
}

function committed(doc: NativeArticle, state: ArticleState, available = !state.deletedAt): ContentWriteResult {
    return {
        id: doc.id, versionId: state.currentVersionId, editRevision: state.editRevision,
        publishedVersionId: state.publishedVersionId ?? null, language: doc.language,
        translationGroup: doc.translationGroup, status: articleEntity(doc, state).status, available,
    };
}

@Injectable()
export class ArticleContentCommands {
    constructor(private readonly store: ArticleContentStore, private readonly categories: CategoryContentStore,
        private readonly site: SiteService, private readonly media: FileCatalog, private readonly promotions: PromotionService,
        private readonly metadata: MetadataService) {}

    get enabled(): boolean { return this.store.enabled; }

    private get api() { return this.store.engine.localApi(); }

    private async findReceipt(actorId: string, commandId: string, req?: ContentTransaction): Promise<ArticleReceipt | undefined> {
        const { docs } = await this.api.find<ArticleReceipt>({ ...nativeCollectionOptions, collection: ARTICLE_RECEIPTS_COLLECTION, req, limit: 1,
            where: { and: [{ actorId: { equals: actorId } }, { commandId: { equals: commandId } }] } });
        return docs[0];
    }

    private async replay(receipt: ArticleReceipt, fingerprint: string, req?: ContentTransaction): Promise<ContentWriteResult> {
        if (receipt.fingerprint !== fingerprint) throw new ConflictException("CONTENT_COMMAND_CONFLICT");
        const result = receipt.result;
        const state = await this.store.state(result.id, req);
        const available = !!state && !state.deletedAt && (!result.versionId || !!await this.store.version(result.id, result.versionId, req));
        return { ...result, available };
    }

    private async transaction(kind: string, id: number | null, input: { commandId: string; expectedRevision?: number }, actor: string,
        work: (context: Context) => Promise<ContentWriteResult>): Promise<ContentWriteResult> {
        if (!actor || actor.length > 64 || !commandUuid.test(input?.commandId || "")) throw new BadRequestException("CONTENT_COMMAND_REQUIRED");
        if (id !== null && (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 1 || input.expectedRevision >= 2147483647)) {
            throw new BadRequestException("CONTENT_REVISION_REQUIRED");
        }
        const commandId = input.commandId.toLowerCase();
        const fingerprint = createHash("sha256").update(JSON.stringify([kind, id, stableInput(input)])).digest("hex");
        try {
            return await this.store.engine.transaction(async req => {
                const site = await this.site.lockContentPolicy(req);
                await lockArticleCatalog(this.store.engine, req);
                const extensionSchema = await systemExtensionFields(this.store.engine, ARTICLE_MODEL_KEY, req, true);
                const existing = await this.findReceipt(actor, commandId, req);
                if (existing) return this.replay(existing, fingerprint, req);
                await this.store.engine.queryTransaction(req, `DELETE FROM mosaic_article_receipts WHERE id IN (
                    SELECT id FROM mosaic_article_receipts WHERE expires_at <= NOW() ORDER BY expires_at LIMIT 100)`);
                const result = await work({ req, site, extensionSchema });
                await this.api.create({ ...nativeCollectionOptions, collection: ARTICLE_RECEIPTS_COLLECTION, req,
                    data: { actorId: actor, commandId, fingerprint, result, expiresAt: new Date(Date.now() + receiptLifetime).toISOString() } });
                return result;
            });
        } catch (error) {
            if (error instanceof HttpException) throw error;
            // A driver can lose the COMMIT reply after the database made the command durable.
            const receipt = await this.findReceipt(actor, commandId).catch(() => undefined);
            if (receipt) return this.replay(receipt, fingerprint);
            throw error;
        }
    }

    private mutate(kind: string, id: number, input: ContentMutationDto, actor: string, work: (context: ArticleContext) => Promise<ContentWriteResult>, deleted = false) {
        return this.transaction(kind, id, input, actor, async context => {
            const { doc, state } = await this.store.requireArticle(id, context.req);
            if (state.deletedAt && !deleted) throw new NotFoundException("ARTICLE_NOT_FOUND");
            const claimed = await this.api.db.updateOne<ArticleState>({ collection: ARTICLE_STATE_COLLECTION, req: context.req,
                where: { and: [{ id: { equals: state.id } }, { editRevision: { equals: input.expectedRevision } }] },
                data: { editRevision: input.expectedRevision + 1, updatedAt: new Date().toISOString() }, options: { atomic: true } });
            if (!claimed) throw new ConflictException({ code: "CONTENT_REVISION_CONFLICT", message: "CONTENT_REVISION_CONFLICT", currentRevision: state.editRevision });
            await this.media.lockContentReferences(context.req);
            return work({ ...context, doc, state: claimed });
        });
    }

    private async persistState(context: ArticleContext, patch: Partial<ArticleState>): Promise<ArticleState> {
        const updated = await this.api.db.updateOne<ArticleState>({ collection: ARTICLE_STATE_COLLECTION, req: context.req,
            where: { id: { equals: context.state.id } }, data: patch, options: { atomic: true } });
        if (!updated) throw new Error("Claimed article state disappeared");
        return updated;
    }

    async create(input: CreateArticleDto, actor: string): Promise<ContentWriteResult> {
        return this.transaction("create", null, input, actor, context => this.createDraft(context, input, actor));
    }

    async createTranslation(id: number, input: CreateTranslationDto, actor: string): Promise<ContentWriteResult> {
        if (!Number.isInteger(input?.sourceVersionId) || input.sourceVersionId < 1 || !canonicalLanguageTag(input.language)) {
            throw new BadRequestException("CONTENT_TRANSLATION_INPUT_REQUIRED");
        }
        const command = { ...input, sourceArticleId: id };
        return this.transaction("create-translation", null, command, actor, async context => {
            const { doc, state } = await this.store.requireArticle(id, context.req);
            if (state.deletedAt) throw new NotFoundException("ARTICLE_NOT_FOUND");
            const language = articleLanguage(context.site, input.language);
            if (doc.language === language) throw new BadRequestException("ARTICLE_TRANSLATION_LANGUAGE_REQUIRED");
            const source = await this.store.version(id, input.sourceVersionId, context.req);
            if (!source) throw snapshotMissing();
            const version = source.version;
            let slug = version.slug;
            if (slug && await this.occupiedSlug(slug, language, context.req)) {
                const suffix = `-${language.split("-")[0]}`;
                slug = slug.slice(0, 200 - suffix.length).replace(/-+$/, "") + suffix;
            }
            const { title, summary, content, coverImages, sortWeight, metadataReferences } = version;
            return this.createDraft(context, { title, summary, content, coverImages, sortWeight, language, metadataReferences: metadataReferences ?? undefined,
                translationGroup: doc.translationGroup, categoryId: version.category, slug }, actor);
        });
    }

    private async createDraft(context: Context, input: Omit<CreateArticleDto, "commandId">, actor: string): Promise<ContentWriteResult> {
        const language = articleLanguage(context.site, input.language);
        const translationGroup = input.translationGroup?.trim() || randomUUID();
        if (await this.store.article({ and: [{ language: { equals: language } }, { translationGroup: { equals: translationGroup } }] }, context.req)) {
            throw new ConflictException("ARTICLE_TRANSLATION_LANGUAGE_EXISTS");
        }
        const scheduledAt = schedule(input.scheduledAt);
        const snapshot = this.snapshot(input, { language, translationGroup } as ArticleSnapshot, actor, 1, context.extensionSchema);
        await this.media.lockContentReferences(context.req);
        const category = await this.checkSnapshot(context, snapshot);
        const displayedCategory = await this.categories.publicValue(category, context.site, context.req);
        snapshot.previewCategory = projectedCategory(displayedCategory, displayedCategory.extensions);
        const doc = await this.api.create<NativeArticle>({ ...nativeCollectionOptions, collection: ARTICLE_COLLECTION,
            req: context.req, draft: true, data: snapshot });
        const current = await this.store.versionByNumber(doc.id, 1, context.req);
        await this.replaceRefs(context.req, current);
        const state = await this.api.create<ArticleState>({ ...nativeCollectionOptions, collection: ARTICLE_STATE_COLLECTION, req: context.req,
            data: { article: doc.id, author: actor, editRevision: 1, currentVersionId: current.id, scheduledAt } });
        await this.track(context, doc.id, current.version, category, true);
        return committed(doc, state);
    }

    async update(id: number, input: UpdateArticleDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("save", id, input, actor, async context => {
            if (input.language !== undefined && canonicalLanguageTag(input.language) !== context.doc.language) throw new BadRequestException("ARTICLE_LANGUAGE_IMMUTABLE");
            if (input.translationGroup !== undefined && input.translationGroup !== context.doc.translationGroup) throw new BadRequestException("ARTICLE_GROUP_IMMUTABLE");
            const current = await this.store.requireVersion(id, context.state.currentVersionId, context.req);
            const patch = input.scheduledAt === undefined ? {} : { scheduledAt: schedule(input.scheduledAt) };
            return this.writeDraft(context, input, current.version, actor, patch);
        });
    }

    async publish(id: number, input: PublishContentDto, actor: string): Promise<ContentWriteResult> {
        if (!Number.isInteger(input?.versionId) || input.versionId < 1) throw new BadRequestException("CONTENT_VERSION_REQUIRED");
        return this.mutate("publish", id, input, actor, async context => {
            const { doc, state, req } = context;
            if (state.currentVersionId !== input.versionId) throw new ConflictException({ code: "CONTENT_VERSION_CONFLICT", message: "CONTENT_VERSION_CONFLICT",
                currentRevision: state.editRevision - 1 });
            const { version } = await this.store.requireVersion(id, input.versionId, req);
            if (!version.slug) throw new BadRequestException("ARTICLE_SLUG_REQUIRED");
            const category = await this.checkSnapshot(context, version, id);
            await this.track(context, id, version, category);
            const versionNumber = await this.store.nextVersionNumber(id, req);
            const displayedCategory = await this.categories.publicValue(category, context.site, req);
            const live = await this.api.update<NativeArticle>({ ...nativeCollectionOptions, collection: ARTICLE_COLLECTION,
                id, req, draft: false, data: { ...version, previewCategory: projectedCategory(displayedCategory, displayedCategory.extensions), versionNumber, editor: actor, _status: "published" } });
            const published = await this.store.versionByNumber(id, versionNumber, req);
            await this.replaceRefs(req, published);
            const next = await this.persistState(context, { publishedVersionId: published.id, currentVersionId: published.id,
                publishedAt: state.publishedAt || new Date().toISOString(), archived: false });
            await this.track(context, id, published.version, category, true);
            await this.site.recordArticlePublication(req, doc.language);
            return committed(live, next);
        });
    }

    async archive(id: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("archive", id, input, actor, async context => {
            const doc = await this.unpublish(context);
            return committed(doc, await this.persistState(context, { archived: true, scheduledAt: null }));
        });
    }

    async remove(id: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("delete", id, input, actor, async context => {
            const { doc, state } = context;
            if (state.publishedVersionId || state.publishedAt) {
                await this.unpublish(context);
                await this.persistState(context, { deletedAt: new Date().toISOString(), deletedBy: actor });
            } else await this.destroyArticle(context);
            return committed(doc, state, false);
        });
    }

    async restore(id: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("restore", id, input, actor, async context => {
            const { state, req } = context;
            if (!state.deletedAt) throw new BadRequestException("ARTICLE_NOT_DELETED");
            const { version } = await this.store.requireVersion(id, state.currentVersionId, req);
            await this.checkSnapshot(context, version, id);
            let doc = context.doc;
            if (state.publishedVersionId) {
                const published = await this.store.requireVersion(id, state.publishedVersionId, req);
                const category = await this.checkSnapshot(context, published.version, id);
                if (!state.archived) {
                    await this.track(context, id, published.version, category);
                    doc = await this.changeMainStatus(context, "published");
                    await this.site.recordArticlePublication(req, doc.language);
                }
            }
            const next = await this.persistState(context, { deletedAt: null, deletedBy: null });
            return committed(doc, next);
        }, true);
    }

    async canPermanentlyDelete(id: number): Promise<{ canDelete: boolean; reason?: string }> {
        const state = await this.store.state(id);
        if (!state) return { canDelete: false, reason: "文章不存在" };
        if (!state.deletedAt) return { canDelete: false, reason: "文章未被删除，请先删除文章" };
        if (state.publishedAt || state.publishedVersionId) return { canDelete: false, reason: "已发布过的文章不支持永久删除，需要保留操作记录" };
        return { canDelete: true };
    }

    async permanentlyDelete(id: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("permanent-delete", id, input, actor, async context => {
            const { doc, state } = context;
            if (!state.deletedAt || state.publishedAt || state.publishedVersionId) throw new BadRequestException("ARTICLE_PERMANENT_DELETE_FORBIDDEN");
            await this.destroyArticle(context);
            return committed(doc, state, false);
        }, true);
    }

    async restoreSnapshot(id: number, versionId: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("restore-snapshot", id, { ...input, versionId } as ContentMutationDto, actor, async context => {
            const source = await this.store.version(id, versionId, context.req);
            if (!source) throw snapshotMissing();
            return this.writeDraft(context, {}, source.version, actor);
        });
    }

    async removeSnapshot(id: number, versionId: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("remove-snapshot", id, { ...input, versionId } as ContentMutationDto, actor, async context => {
            if (!await this.store.version(id, versionId, context.req)) throw snapshotMissing();
            const { doc, state, req } = context;
            if (versionId === state.currentVersionId || versionId === state.publishedVersionId) throw protectedVersion();
            if ((await this.pinnedVersions(id, [versionId], req)).size) throw protectedVersion();
            await this.removeVersions(id, [versionId], req);
            return committed(doc, state);
        });
    }

    async removeDraftSnapshots(id: number, input: ContentMutationDto, actor: string): Promise<ContentWriteResult> {
        return this.mutate("remove-draft-snapshots", id, input, actor, async context => {
            const { doc, state, req } = context;
            const versions = await this.store.versions(id, req);
            const obsolete = versions.filter(row => row.id !== state.currentVersionId && row.id !== state.publishedVersionId && row.version._status === "draft");
            await this.removeVersions(id, obsolete.map(row => row.id), req);
            return committed(doc, state);
        });
    }

    updateScheduledTime(id: number, input: ContentMutationDto & { scheduledAt: string | null }, actor: string) {
        if (input?.scheduledAt === undefined) throw new BadRequestException("CONTENT_SCHEDULE_REQUIRED");
        return this.mutate("schedule", id, input, actor, async context => {
            if (context.doc._status !== "draft" || context.state.archived) throw new BadRequestException("ARTICLE_SCHEDULE_REQUIRES_DRAFT");
            const scheduledAt = schedule(input.scheduledAt);
            const next = await this.persistState(context, { scheduledAt });
            await this.api.create({ ...nativeCollectionOptions, collection: ARTICLE_OPERATIONS_COLLECTION, req: context.req,
                data: { article: id, actor, operationType: scheduledAt ? "schedule_publish" : "cancel_schedule", status: "success",
                    description: scheduledAt ? `设置预定发布时间: ${scheduledAt}` : "取消预定发布",
                    beforeData: { scheduledAt: context.state.scheduledAt }, afterData: { scheduledAt } } });
            return committed(context.doc, next);
        });
    }

    private snapshot(input: Partial<CreateArticleDto>, source: Partial<ArticleSnapshot>, actor: string, versionNumber: number, schema: ExtensionState): ArticleSnapshot {
        const title = input.title ?? source.title;
        const content = input.content ?? source.content;
        const directCovers = input.coverImages !== undefined ? input.coverImages || [] : source.coverImages || [];
        const refs = articleReferences(input.metadataReferences) ?? source.metadataReferences;
        if ((!title?.trim() && !refs?.title) || (!content && !refs?.content)) throw new BadRequestException("ARTICLE_CONTENT_REQUIRED");
        const coverSlots = Object.keys(refs ?? {}).filter(path => path.startsWith("coverImages.")).map(path => Number(path.split(".")[1]) + 1);
        const covers = Array.from({ length: Math.max(directCovers.length, ...coverSlots) }, (_, index) => {
            const url = directCovers[index];
            return !url && refs?.[`coverImages.${index}`] ? "" : cleanCoverImages([url])[0];
        });
        const text = (field: "summary" | "seoTitle" | "seoDescription" | "seoKeywords") => (input[field] !== undefined ? input[field] : source[field])?.trim() || null;
        return { title: title?.trim() ? title : "Untitled", content: cleanArticleHtml(content || "<p></p>", "preserve"),
            summary: text("summary"), seoTitle: text("seoTitle"), seoDescription: text("seoDescription"),
            extensions: applySystemExtensions(schema, input, source.extensions),
            metadataReferences: refs,
            promotionKey: input.promotionKey === undefined ? source.promotionKey : input.promotionKey,
            seoKeywords: text("seoKeywords"), coverImages: covers,
            sortWeight: input.sortWeight ?? source.sortWeight ?? 0, category: input.categoryId ?? source.category,
            slug: (input.slug !== undefined ? input.slug : source.slug)?.trim() || null, translationGroup: source.translationGroup, language: source.language,
            versionNumber, editor: actor, _status: "draft" };
    }

    private occupiedSlug(slug: string, language: string, req: ContentTransaction) {
        return this.store.article({ and: [{ slug: { equals: slug } }, { language: { equals: language } }] }, req);
    }

    private async checkSnapshot(context: Context, snapshot: ArticleSnapshot, articleId?: number) {
        articleLanguage(context.site, snapshot.language);
        if (snapshot.extensions) applySystemExtensions(context.extensionSchema,
            { extensions: snapshot.extensions, expectedDefinitionRevision: context.extensionSchema.definitionRevision });
        const category = await this.categories.byId(snapshot.category, context.req);
        if (!category) throw new NotFoundException("CATEGORY_NOT_FOUND");
        if (snapshot.slug) {
            if (!validateSlugFormat(snapshot.slug)) throw new BadRequestException("INVALID_SLUG_FORMAT");
            const occupied = await this.occupiedSlug(snapshot.slug, snapshot.language, context.req);
            if (occupied && occupied.id !== articleId) throw new ConflictException("ARTICLE_SLUG_ALREADY_EXISTS");
        }
        const maximum = category.config?.maxCoverImages || 5;
        if (snapshot.coverImages?.length > maximum) throw new BadRequestException({ code: ArticleHttpCode.COVER_IMAGES_EXCEED_LIMIT, message: `封面图片数量不能超过 ${maximum} 张` });
        if (snapshot.promotionKey != null) await this.promotions.assertReference(snapshot.promotionKey, context.req);
        if (!snapshot.metadataReferences?.content) await this.metadata.checkArticle(snapshot.content);
        articleReferences(snapshot.metadataReferences ?? undefined, maximum);
        const covers = directCoverImageUrls(snapshot);
        await this.media.validateContentMedia(context.req, articleMediaUrls(snapshot.content, covers), articleMediaUrls(snapshot.content, covers, true));
        return category;
    }

    private async writeDraft(context: ArticleContext, input: Partial<CreateArticleDto>, previous: ArticleSnapshot, actor: string, patch: Partial<ArticleState> = {}) {
        const { doc, state, req } = context;
        const versionNumber = await this.store.nextVersionNumber(doc.id, req);
        const snapshot = this.snapshot(input, previous, actor, versionNumber, context.extensionSchema);
        const category = await this.checkSnapshot(context, snapshot, doc.id);
        const displayedCategory = await this.categories.publicValue(category, context.site, req);
        snapshot.previewCategory = projectedCategory(displayedCategory, displayedCategory.extensions);
        await this.api.update({ ...nativeCollectionOptions, collection: ARTICLE_COLLECTION, id: doc.id, req, draft: true, data: snapshot });
        const version = await this.store.versionByNumber(doc.id, versionNumber, req);
        await this.replaceRefs(req, version);
        const next = await this.persistState(context, { ...patch, currentVersionId: version.id });
        await this.track(context, doc.id, version.version, category, true);
        const maximum = category.config?.maxVersions || 10;
        const obsolete = await this.store.engine.queryTransaction<{ id: number }>(req, `WITH prior AS (
            SELECT id, version__status, row_number() OVER (ORDER BY id DESC) AS position FROM _mosaic_articles_v WHERE parent_id = $1
        ) SELECT id FROM prior WHERE position > $2 AND version__status = 'draft' AND id <> $3 AND ($4::int IS NULL OR id <> $4)`,
        [doc.id, maximum, next.currentVersionId, state.publishedVersionId ?? null]);
        await this.removeVersions(doc.id, obsolete.map(row => row.id), req);
        return committed(doc, next);
    }

    private replaceRefs(req: ContentTransaction, version: NativeArticleVersion) {
        return this.media.replaceContentReferences(req, { kind: "article-version", key: String(version.id) },
            articleMediaUrls(version.version.content, directCoverImageUrls(version.version)));
    }

    private async track(context: Context, id: number, snapshot: ArticleSnapshot, category: Awaited<ReturnType<CategoryContentStore["byId"]>>, draft = false) {
        const plan = articleReferencePlan(snapshot, context.extensionSchema, category.config?.maxCoverImages || 5, draft);
        await this.metadata.trackContentValues(articleReferenceConsumer(id, draft), [plan], context.req, context.site);
    }

    private async removeVersions(articleId: number, ids: number[], req: ContentTransaction): Promise<void> {
        if (!ids.length) return;
        const pinned = await this.pinnedVersions(articleId, ids, req);
        const removable = ids.filter(id => !pinned.has(id));
        if (!removable.length) return;
        for (const id of removable) await this.media.removeContentReferences(req, { kind: "article-version", key: String(id) });
        await this.api.db.deleteVersions({ collection: ARTICLE_COLLECTION, req, where: { and: [{ parent: { equals: articleId } }, { id: { in: removable } }] } });
    }

    private async pinnedVersions(articleId: number, ids: number[], req: ContentTransaction) {
        const subjects = ids.map(id => `article/${articleId}/${id}/`);
        const rows = await this.store.engine.queryTransaction<{ id: number }>(req, `
            SELECT DISTINCT split_part(p.subject, '/', 3)::int AS id
            FROM mosaic_metadata_previews p
            WHERE p.expires_at > now() AND left(p.subject, length(p.subject) - length(split_part(p.subject, '/', 4))) = ANY($1::text[])
        `, [subjects]);
        return new Set(rows.map(row => row.id));
    }

    private async changeMainStatus(context: ArticleContext, status: "draft" | "published"): Promise<NativeArticle> {
        // Keep native snapshots immutable while changing whether the main document is publicly visible.
        const changed = await this.api.db.updateOne<NativeArticle>({ collection: ARTICLE_COLLECTION, req: context.req,
            where: { id: { equals: context.doc.id } }, data: { _status: status, updatedAt: new Date().toISOString() }, options: { atomic: true } });
        if (!changed) throw new Error("Article status update lost its document");
        return changed;
    }

    private async unpublish(context: ArticleContext): Promise<NativeArticle> {
        if (context.doc._status !== "published") return context.doc;
        const changed = await this.changeMainStatus(context, "draft");
        await this.metadata.clearContentValues(articleReferenceConsumer(context.doc.id), context.req);
        await this.site.recordArticlePublication(context.req, context.doc.language);
        return changed;
    }

    private async destroyArticle(context: ArticleContext): Promise<void> {
        const { doc, state, req } = context;
        await this.metadata.clearContentValues(articleReferenceConsumer(doc.id, true), req);
        await this.metadata.clearContentValues(articleReferenceConsumer(doc.id), req);
        const versions = await this.store.versions(doc.id, req);
        if ((await this.pinnedVersions(doc.id, versions.map(version => version.id), req)).size) throw protectedVersion();
        await this.removeVersions(doc.id, versions.map(version => version.id), req);
        await this.api.delete({ ...nativeCollectionOptions, collection: ARTICLE_OPERATIONS_COLLECTION, req,
            where: { article: { equals: doc.id } } });
        await this.api.delete({ ...nativeCollectionOptions, collection: ARTICLE_STATE_COLLECTION, req, id: state.id });
        await this.api.delete({ ...nativeCollectionOptions, collection: ARTICLE_COLLECTION, req, id: doc.id });
    }
}
