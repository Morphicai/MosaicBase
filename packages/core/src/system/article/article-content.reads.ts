import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { canonicalLanguageTag, SiteConfig } from "@mosaic-base/site-contract";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { categoryEntity, CategoryContentStore } from "../category/category-content.store";
import { CategoryEntity } from "../category/entities/category.entity";
import type { ContentTransaction } from "../content-engine/content-engine.service";
import { SiteService } from "../site/site.service";
import { ArticleSnapshot, ArticleState, articleEntity, articleIdExists, articleNotFound, ArticleContentStore, NativeArticle, versionEntity } from "./article-content.store";
import { ArticleListItemDto } from "./dto/article-list-item.dto";
import { FindAllArticleDto } from "./dto/find-all-article.dto";
import { PaginatedArticleListDto } from "./dto/paginated-article-list.dto";
import { ArticleTranslationSummaryDto, PaginatedArticleDto } from "./dto/paginated-article.dto";
import { PublicArticleDetailDto } from "./dto/public-article-detail.dto";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleHttpCode } from "./enums/article-http-code.enum";
import { containsPattern } from "./utils/like-pattern";
import { ARTICLE_MODEL_KEY, CATEGORY_MODEL_KEY, publicSystemExtensions, systemExtensionFields, type ExtensionValues } from "../content-engine/system-content-models";

import { PromotionService, PromotionPin } from "../promotion/promotion.service";
import { MetadataService } from "../metadata/metadata.service";
import { articleReferenceConsumer, articleReferencePlan, projectArticleReferences } from "./article-field-references";
import { referenceValue } from "../content-engine/native-field-references";
import type { ContentReferenceField } from "../metadata/metadata-values";

export type ArticleMetadataPin = { id?: string | null; actor: string };

export function articleLanguage(site: Pick<SiteConfig, "defaultLanguage" | "enabledLanguages">, requested?: string): string {
    const language = requested === undefined ? site.defaultLanguage : canonicalLanguageTag(requested);
    if (!language || !site.enabledLanguages.includes(language)) throw new BadRequestException("ARTICLE_LANGUAGE_NOT_ENABLED");
    return language;
}

export function projectedCategory(category: Pick<CategoryEntity, "id" | "code" | "name" | "description" | "icon" | "translations"> | undefined, extensions?: ExtensionValues): CategoryEntity | null {
    if (!category) return null;
    const { id, code, name, description, icon, translations } = category;
    return Object.assign(new CategoryEntity(), { id, code, name, description, icon }, translations && { translations }, extensions && { extensions });
}

interface ListingRow {
    article: NativeArticle;
    state: ArticleState;
    category: Parameters<typeof categoryEntity>[0] | null;
    versionCreatedAt: string | null;
    versionStatus: "draft" | "published" | null;
}

const stateProjection = `jsonb_build_object('editRevision', s.edit_revision, 'author', s.author, 'currentVersionId', s.current_version_id,
    'publishedVersionId', s.published_version_id, 'publishedAt', s.published_at, 'scheduledAt', s.scheduled_at,
    'deletedAt', s.deleted_at, 'deletedBy', s.deleted_by, 'archived', s.archived, 'updatedAt', s.updated_at) AS state`;
const categoryProjection = `CASE WHEN c.id IS NULL THEN NULL ELSE jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'description', c.description,
    'icon', c.icon, 'config', c.config, 'sortWeight', c.sort_weight, 'parent', c.parent_id, 'createdAt', c.created_at, 'updatedAt', c.updated_at,
    'extensions', c.extensions, 'metadataReferences', c.metadata_references, 'translations', c.translations) END AS category`;

@Injectable()
export class ArticleContentReads {
    constructor(private readonly store: ArticleContentStore, private readonly categories: CategoryContentStore, private readonly site: SiteService,
        private readonly promotions: PromotionService, private readonly metadata: MetadataService) {}

    get enabled(): boolean { return this.store.enabled; }

    async findOne(id: number): Promise<ArticleEntity> {
        return this.store.engine.transaction(async req => {
            const { doc, state } = await this.store.requireArticle(id, req);
            return this.managementDetail(doc, state, req, true);
        }, true);
    }

    async findBySlug(slug: string): Promise<ArticleEntity> {
        return this.store.engine.transaction(async req => {
            const doc = await this.store.article({ slug: { equals: slug } }, req);
            if (!doc) throw articleNotFound();
            const state = await this.store.state(doc.id, req);
            if (!state) throw new Error("Article has no state");
            return this.managementDetail(doc, state, req);
        }, true);
    }

    private async managementDetail(doc: NativeArticle, state: ArticleState, req: ContentTransaction, includeHistory = false): Promise<ArticleEntity> {
        const article = articleEntity(doc, state);
        article.category = await this.categories.byId(doc.category, req);
        if (includeHistory) article.versions = (await this.store.versions(doc.id, req)).map(version => versionEntity(version, state));
        const version = async (id: number) => {
            if (!id) return null;
            if (article.versions) return article.versions.find(snapshot => snapshot.id === id) ?? null;
            return versionEntity(await this.store.requireVersion(doc.id, id, req), state);
        };
        article.currentVersion = await version(state.currentVersionId);
        article.publishedVersion = await version(state.publishedVersionId);
        return article;
    }

    async findVersions(articleId: number): Promise<ArticleVersionEntity[]> {
        return this.store.engine.transaction(async req => {
            const { state } = await this.store.requireArticle(articleId, req);
            return (await this.store.versions(articleId, req)).map(version => versionEntity(version, state));
        }, true);
    }

    async findVersion(articleId: number, versionId: number): Promise<ArticleVersionEntity> {
        return this.store.engine.transaction(async req => {
            const { doc, state } = await this.store.requireArticle(articleId, req);
            const snapshot = await this.store.version(articleId, versionId, req);
            if (!snapshot) throw new NotFoundException("CONTENT_VERSION_NOT_FOUND");
            return Object.assign(versionEntity(snapshot, state), { article: articleEntity(doc, state) });
        }, true);
    }

    async findPublic(input: { id: number } | { slug: string }, requested?: string): Promise<PublicArticleDetailDto> {
        return this.store.engine.transaction(async req => {
            const site = await this.site.readContentPolicy(req);
            const language = requested === undefined ? site.defaultLanguage : canonicalLanguageTag(requested);
            if (!language) throw new BadRequestException("ARTICLE_LANGUAGE_NOT_ENABLED");
            if (!site.enabledLanguages.includes(language)) throw articleNotFound();
            if ("id" in input && !articleIdExists(input.id)) throw articleNotFound();
            const condition = "id" in input ? { id: { equals: input.id } } : { slug: { equals: input.slug } };
            const doc = await this.store.article({ and: [condition, { language: { equals: language } }, { _status: { equals: "published" } }] }, req);
            if (!doc) throw articleNotFound();
            const state = await this.store.state(doc.id, req);
            if (!state) throw new Error("Article has no state");
            return this.detail(doc.id, doc, doc, state, site, req);
        }, true);
    }

    async pinPromotion(id: number, versionId: number) {
        return this.store.engine.transaction(async req => {
            const site = await this.site.readContentPolicy(req);
            const { doc, state } = await this.store.requireArticle(id, req);
            if (state.deletedAt) throw articleNotFound();
            const { version } = await this.store.requireVersion(id, versionId, req);
            return version.promotionKey ? this.promotions.pin(version.promotionKey, doc.language, site, req) : null;
        }, true);
    }

    async pinForPreview(id: number, versionId: number, actor: string) {
        return this.store.engine.transaction(async req => {
            const site = await this.site.lockContentPolicy(req);
            const { doc, state } = await this.store.requireArticle(id, req);
            if (state.deletedAt) throw articleNotFound();
            const { version } = await this.store.requireVersion(id, versionId, req);
            const subject = `article/${id}/${versionId}/${actor}`;
            const promotion = version.promotionKey ? await this.promotions.pin(version.promotionKey, doc.language, site, req) : null;
            const pin = promotion ? await this.promotions.pinForPreview(promotion, site, req, subject) : null;
            const schema = await systemExtensionFields(this.store.engine, ARTICLE_MODEL_KEY, req);
            const category = await this.categories.byId(version.category, req);
            const plan = articleReferencePlan(version, schema, category?.config?.maxCoverImages || 5);
            const metadata = await this.metadata.pinContentValues(articleReferenceConsumer(id), plan.fields, plan.values, { locale: version.language, policy: site }, subject, req);
            return { pin, metadata };
        });
    }

    async preview(id: number, versionId: number, requested: string, pin?: PromotionPin | null, metadata?: ArticleMetadataPin): Promise<PublicArticleDetailDto> {
        return this.store.engine.transaction(async req => {
            const site = await this.site.readContentPolicy(req);
            const language = articleLanguage(site, requested);
            const { doc, state } = await this.store.requireArticle(id, req);
            if (doc.language !== language || state.deletedAt) throw articleNotFound();
            const { version, createdAt } = await this.store.requireVersion(id, versionId, req);
            return this.detail(id, version, doc, state, site, req, { createdAt, pin: pin?.key === version.promotionKey ? pin : null,
                metadata: { id: metadata?.id, subject: `article/${id}/${versionId}/${metadata?.actor ?? ""}` } });
        }, true);
    }

    private async detail(id: number, view: ArticleSnapshot, doc: NativeArticle, state: ArticleState, site: SiteConfig, req: ContentTransaction,
        preview?: { createdAt: string; pin: PromotionPin | null; metadata: { id?: string | null; subject: string } }): Promise<PublicArticleDetailDto> {
        const record = await this.categories.byId(view.category, req);
        const categoryRecord = preview ? view.previewCategory : await this.categories.publicValue(record, site, req);
        const category = projectedCategory(categoryRecord, categoryRecord?.extensions
            ? publicSystemExtensions(await systemExtensionFields(this.store.engine, CATEGORY_MODEL_KEY, req), categoryRecord.extensions)
            : undefined);
        const schema = await systemExtensionFields(this.store.engine, ARTICLE_MODEL_KEY, req);
        const plan = articleReferencePlan(view, schema, record?.config?.maxCoverImages || 5);
        const { data } = preview?.metadata.id
            ? await this.metadata.readContentValuePreview(preview.metadata.id, preview.metadata.subject, req)
            : await this.metadata.resolveContentValues(plan.fields, plan.values, { locale: view.language, policy: site }, req);
        const projected = projectArticleReferences(view, plan.values, data);
        const directExtensions = publicSystemExtensions(schema, view.extensions) ?? {};
        const extensions = Object.fromEntries(schema.fields.filter(field => field.public).flatMap(({ key }) => {
            const value = referenceValue(plan.values, data, `extensions.${key}`, directExtensions[key], undefined);
            return value === undefined ? [] : [[key, value]];
        }));
        const translations = await this.store.engine.queryTransaction<{ language: string; slug: string }>(req, `SELECT language, slug
            FROM mosaic_articles WHERE translation_group = $1 AND id <> $2 AND language = ANY($3::text[]) AND _status = 'published' ORDER BY language`,
        [view.translationGroup, id, site.enabledLanguages]);
        return {
            id, slug: view.slug, language: view.language, translations, status: view._status,
            publishedAt: view._status === "published" && state.publishedAt ? new Date(state.publishedAt) : null,
            category, title: projected.title, summary: projected.summary,
            content: projected.content, coverImages: projected.coverImages || [], sortWeight: view.sortWeight, seoTitle: projected.seoTitle || "",
            seoDescription: projected.seoDescription || "", seoKeywords: projected.seoKeywords || "",
            ...(Object.keys(extensions).length && { extensions }),
            ...(view.promotionKey && { promotion: await this.promotions.project(
                preview ? preview.pin : await this.promotions.pin(view.promotionKey, view.language, site, req), site, req, preview?.metadata.subject) }),
            createDate: new Date(doc.createdAt), updateDate: new Date(preview?.createdAt ?? doc.updatedAt),
        };
    }

    async list(query: FindAllArticleDto, deleted = false): Promise<PaginatedArticleDto> {
        return this.store.engine.transaction(async req => {
            const result = await this.listRows(query, req, { deleted });
            const items = result.items.map(row => this.managementItem(row));
            const groups = [...new Set(items.map(item => item.translationGroup))];
            if (groups.length && !deleted) {
                const translations = await this.store.engine.queryTransaction<ArticleTranslationSummaryDto & { group: string }>(req,
                    `SELECT a.id, a.language, a.translation_group AS "group", CASE WHEN s.archived THEN 'archived' ELSE a._status::text END AS status
                    FROM mosaic_articles a JOIN mosaic_article_state s ON s.article_id = a.id
                    WHERE a.translation_group = ANY($1::text[]) AND s.deleted_at IS NULL ORDER BY a.language`, [groups]);
                const byGroup = new Map<string, ArticleTranslationSummaryDto[]>();
                for (const { group, ...translation } of translations) {
                    const list = byGroup.get(group) ?? [];
                    list.push(translation);
                    byGroup.set(group, list);
                }
                for (const item of items) Object.assign(item, { translations: byGroup.get(item.translationGroup) ?? [] });
            }
            return { ...result, items };
        }, true);
    }

    async listPublic(query: FindAllArticleDto): Promise<PaginatedArticleListDto> {
        return this.store.engine.transaction(async req => {
            const policy = await this.site.readContentPolicy(req);
            const language = articleLanguage(policy, query.language);
            const result = await this.listRows(query, req, { language });
            const schema = await systemExtensionFields(this.store.engine, ARTICLE_MODEL_KEY, req);
            const fields: Record<string, ContentReferenceField> = {}, values: Record<string, unknown> = {};
            const plans = result.items.map(({ article, category }, index) => {
                const plan = articleReferencePlan(article, schema, category?.config?.maxCoverImages || 5);
                for (const [key, field] of Object.entries(plan.fields)) {
                    fields[`${index}.${key}`] = field;
                    values[`${index}.${key}`] = plan.values[key];
                }
                return plan;
            });
            const { data } = await this.metadata.resolveContentValues(fields, values, { locale: language, policy }, req);
            const categories = new Map<number, CategoryEntity>();
            const items: ArticleListItemDto[] = [];
            for (const [index, { article: doc, state, category }] of result.items.entries()) {
                if (category && !categories.has(category.id)) categories.set(category.id, await this.categories.publicValue(categoryEntity(category), policy, req));
                const plan = plans[index];
                const resolved = Object.fromEntries(Object.keys(plan.fields).map(path => [path, data[`${index}.${path}`]]));
                const display = projectArticleReferences(doc, plan.values, resolved);
                items.push({
                    id: doc.id, slug: doc.slug, language: doc.language, status: "published",
                    publishedAt: new Date(state.publishedAt), createDate: new Date(doc.createdAt), updateDate: new Date(doc.updatedAt),
                    category: category ? projectedCategory(categories.get(category.id)) : null,
                    title: display.title, summary: display.summary || "", coverImages: display.coverImages || [], sortWeight: doc.sortWeight || 0,
                    seoTitle: display.seoTitle || "", seoDescription: display.seoDescription || "", seoKeywords: display.seoKeywords || "",
                });
            }
            return { ...result, items };
        }, true);
    }

    async scheduled(due: boolean): Promise<ArticleEntity[]> {
        return this.store.engine.transaction(async req => {
            const result = await this.listRows({}, req, { due });
            return result.items.map(row => this.managementItem(row));
        }, true);
    }

    private managementItem(row: ListingRow): ArticleEntity {
        const article = articleEntity(row.article, row.state);
        article.category = row.category ? categoryEntity(row.category) : null;
        article.currentVersion = versionEntity({ id: row.state.currentVersionId, parent: row.article.id,
            version: { ...row.article, _status: row.versionStatus }, createdAt: row.versionCreatedAt }, row.state);
        return article;
    }

    private async listRows(query: FindAllArticleDto, req: ContentTransaction, mode: { deleted?: boolean; language?: string; due?: boolean }) {
        const { page = 1, pageSize = 10 } = query;
        if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 1000 || !Number.isSafeInteger((page - 1) * pageSize)) {
            throw new BadRequestException("ARTICLE_PAGINATION_INVALID");
        }
        const publicRead = mode.language !== undefined;
        const field = (name: string) => publicRead ? `a.${name}` : `v.version_${name}`;
        const stateStatus = "CASE WHEN s.archived THEN 'archived' WHEN s.deleted_at IS NOT NULL AND s.published_version_id IS NOT NULL THEN 'published' ELSE a._status::text END";
        const where = [publicRead ? "a._status = 'published'" : `s.deleted_at IS ${mode.deleted ? "NOT " : ""}NULL`];
        const params: unknown[] = [];
        const bind = (value: unknown) => `$${params.push(value)}`;
        if (publicRead || query.language) where.push(`a.language = ${bind(mode.language ?? query.language)}`);
        if (!publicRead && query.status) where.push(`(${stateStatus}) = ${bind(query.status)}`);
        if (query.translationGroup) where.push(`a.translation_group = ${bind(query.translationGroup)}`);
        let searchJoin = "";
        if (query.keyword) {
            const keyword = bind(containsPattern(query.keyword));
            const domain = publicRead ? "articles" : "article-drafts";
            const secondary = publicRead ? "summary" : "content";
            searchJoin = `LEFT JOIN mosaic_content_reference_projections title_projection
                    ON title_projection.consumer = '${domain}/' || a.id AND title_projection.locale = a.language AND title_projection.field = 'title'
                LEFT JOIN mosaic_content_reference_projections secondary_projection
                    ON secondary_projection.consumer = '${domain}/' || a.id AND secondary_projection.locale = a.language AND secondary_projection.field = '${secondary}'`;
            const effective = (alias: string, name: string) => `CASE WHEN ${alias}.field IS NULL THEN ${field(name)} ELSE ${alias}.value #>> '{}' END`;
            where.push(`(${effective("title_projection", "title")} ILIKE ${keyword} ESCAPE '!' OR ${effective("secondary_projection", secondary)} ILIKE ${keyword} ESCAPE '!')`);
        }
        if (query.categoryCode || query.categoryId) {
            const category = query.categoryCode ? await this.categories.byCode(query.categoryCode, req) : await this.categories.byId(query.categoryId, req);
            if (!category) throw new NotFoundException({ code: ArticleHttpCode.CATEGORY_NOT_FOUND, message: "分类不存在" });
            const cat = bind(category.id);
            where.push(query.categoryScope === "exact" ? `${field("category_id")} = ${cat}` : `${field("category_id")} IN (
                WITH RECURSIVE branch(id) AS (SELECT id FROM mosaic_categories WHERE id = ${cat}
                UNION SELECT child.id FROM mosaic_categories child JOIN branch ON child.parent_id = branch.id)
                SELECT id FROM branch)`);
        }
        if (mode.due !== undefined) where.push(`a._status = 'draft' AND NOT s.archived AND s.scheduled_at ${mode.due ? "<=" : ">"} NOW()`);
        const sort = mode.due !== undefined ? "s.scheduled_at" : query.sortBy === "sortWeight" ? field("sort_weight") :
            query.sortBy === "updateDate" ? (publicRead ? "a.updated_at" : "s.updated_at") :
                mode.deleted && !query.sortBy ? "s.deleted_at" : "s.published_at";
        const direction = mode.due !== undefined || query.sortOrder === "ASC" ? "ASC" : "DESC";
        const from = `FROM mosaic_articles a JOIN mosaic_article_state s ON s.article_id = a.id
            ${publicRead ? "" : "JOIN _mosaic_articles_v v ON v.id = s.current_version_id AND v.parent_id = a.id"}
            LEFT JOIN mosaic_categories c ON c.id = ${field("category_id")} ${searchJoin} WHERE ${where.join(" AND ")}`;
        const [{ total }] = await this.store.engine.queryTransaction<{ total: number }>(req, `SELECT count(*)::int AS total ${from}`, params);
        const limit = mode.due !== undefined ? "" : `LIMIT ${bind(pageSize)} OFFSET ${bind((page - 1) * pageSize)}`;
        const items = await this.store.engine.queryTransaction<ListingRow>(req, `SELECT
            jsonb_build_object('id', a.id, 'language', a.language, 'translationGroup', a.translation_group,
                'slug', ${publicRead ? "a.slug" : "v.version_slug"}, 'category', ${field("category_id")},
                'title', ${field("title")}, 'summary', ${field("summary")}, 'content', ${publicRead ? "NULL" : field("content")},
                'coverImages', ${field("cover_images")}, 'versionNumber', ${field("version_number")}, 'editor', ${publicRead ? "NULL" : field("editor")},
                'sortWeight', ${field("sort_weight")}, 'seoTitle', ${field("seo_title")}, 'seoDescription', ${field("seo_description")},
                'seoKeywords', ${field("seo_keywords")}, 'extensions', ${field("extensions")}, 'metadataReferences', ${field("metadata_references")},
                '_status', a._status, 'createdAt', a.created_at, 'updatedAt', a.updated_at) AS article,
            ${stateProjection}, ${categoryProjection}, ${publicRead ? "NULL" : "v.created_at"} AS "versionCreatedAt",
            ${publicRead ? "NULL" : "v.version__status"} AS "versionStatus"
            ${from} ORDER BY ${sort} ${direction} NULLS LAST, a.id DESC ${limit}`, params);
        return { items, total, page, pageSize, totalPages: Math.ceil(total / pageSize) };
    }

    async getStats(): Promise<{ total: number; draft: number; published: number; archived: number }> {
        const rows = await this.store.engine.transaction(req => this.store.engine.queryTransaction<{ total: number; draft: number; published: number; archived: number }>(req,
            `SELECT count(*)::int AS total, count(*) FILTER (WHERE s.archived)::int AS archived,
                count(*) FILTER (WHERE NOT s.archived AND a._status = 'draft' AND s.deleted_at IS NULL)::int AS draft,
                count(*) FILTER (WHERE NOT s.archived AND (a._status = 'published' OR (s.deleted_at IS NOT NULL AND s.published_version_id IS NOT NULL)))::int AS published
            FROM mosaic_articles a JOIN mosaic_article_state s ON s.article_id = a.id`));
        return rows[0];
    }
}
