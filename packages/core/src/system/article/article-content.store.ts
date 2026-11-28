import { GoneException, Injectable, NotFoundException } from "@nestjs/common";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { ContentEngine, ContentTransaction } from "../content-engine/content-engine.service";
import type { CategoryEntity } from "../category/entities/category.entity";
import { ARTICLE_COLLECTION, ARTICLE_STATE_COLLECTION } from "./article-content-model";
import { ArticleEntity } from "./entities/article.entity";
import type { ExtensionValues } from "../content-engine/system-content-models";

type ArticleStatus = "draft" | "published";

export interface ArticleSnapshot {
    language: string;
    translationGroup: string;
    slug: string | null;
    category: number;
    promotionKey?: string | null;
    previewCategory?: Pick<CategoryEntity, "id" | "code" | "name" | "description" | "icon" | "extensions">;
    title: string;
    summary: string | null;
    content: string;
    coverImages?: string[] | null;
    sortWeight: number;
    seoTitle: string | null;
    seoDescription: string | null;
    seoKeywords: string | null;
    extensions?: ExtensionValues | null;
    metadataReferences?: Record<string, unknown>;
    editor: string;
    versionNumber: number;
    _status: ArticleStatus;
}

export interface NativeArticle extends ArticleSnapshot {
    id: number;
    createdAt: string;
    updatedAt: string;
}

export interface NativeArticleVersion {
    id: number;
    parent: number;
    version: ArticleSnapshot;
    createdAt: string;
}

export interface ArticleState {
    id: number;
    article: number;
    author: string;
    editRevision: number;
    currentVersionId: number;
    publishedVersionId?: number | null;
    publishedAt?: string | null;
    scheduledAt?: string | null;
    archived: boolean;
    deletedAt?: string | null;
    deletedBy?: string | null;
    updatedAt: string;
}

export const nativeCollectionOptions = { depth: 0, overrideAccess: true };

export function articleIdExists(id: number): boolean {
    return Number.isInteger(id) && id > 0 && id <= 2147483647;
}

export function articleNotFound(): NotFoundException {
    return new NotFoundException("ARTICLE_NOT_FOUND");
}

export function versionEntity(snapshot: NativeArticleVersion, state: ArticleState): ArticleVersionEntity {
    const { id, parent, createdAt, version } = snapshot;
    return Object.assign(new ArticleVersionEntity(), {
        id, articleId: parent, versionNumber: version.versionNumber, title: version.title,
        summary: version.summary ?? null, content: version.content, coverImages: version.coverImages || [], sortWeight: version.sortWeight,
        seoTitle: version.seoTitle ?? null, seoDescription: version.seoDescription ?? null, seoKeywords: version.seoKeywords ?? null,
        extensions: version.extensions ?? undefined, promotionKey: version.promotionKey ?? null,
        metadataReferences: version.metadataReferences ?? undefined,
        status: version._status, isCurrent: state.currentVersionId === id, userId: version.editor,
        publicationMeta: { slug: version.slug ?? null, categoryId: version.category }, createDate: new Date(createdAt),
    });
}

const date = (value?: string | null) => value ? new Date(value) : null;

export function articleEntity(doc: NativeArticle, state: ArticleState): ArticleEntity {
    const { id, language, translationGroup, _status, createdAt, category, slug } = doc;
    return Object.assign(new ArticleEntity(), {
        id, language, translationGroup, slug: slug ?? null, categoryId: category,
        status: state.archived ? "archived" : state.deletedAt && state.publishedVersionId ? "published" : _status,
        editRevision: state.editRevision, currentVersionId: state.currentVersionId,
        publishedVersionId: state.publishedVersionId ?? null, userId: state.author,
        publishedAt: date(state.publishedAt), scheduledAt: date(state.scheduledAt),
        isDeleted: !!state.deletedAt, deletedAt: date(state.deletedAt), deletedBy: state.deletedBy ?? null,
        createDate: new Date(createdAt), updateDate: new Date(state.updatedAt),
    });
}

@Injectable()
export class ArticleContentStore {
    constructor(readonly engine: ContentEngine) {}

    get enabled(): boolean { return this.engine.supportsTransactions; }

    async article(where: object, req?: ContentTransaction): Promise<NativeArticle | undefined> {
        return (await this.engine.localApi().find<NativeArticle>({ collection: ARTICLE_COLLECTION, ...nativeCollectionOptions, where,
            req, draft: false, limit: 1 })).docs[0];
    }

    async state(id: number, req?: ContentTransaction): Promise<ArticleState | undefined> {
        if (!articleIdExists(id)) return undefined;
        return (await this.engine.localApi().find<ArticleState>({ collection: ARTICLE_STATE_COLLECTION, ...nativeCollectionOptions,
            where: { article: { equals: id } }, req, limit: 1 })).docs[0];
    }

    async document(id: number, req?: ContentTransaction): Promise<NativeArticle | undefined> {
        return articleIdExists(id) ? this.article({ id: { equals: id } }, req) : undefined;
    }

    async requireArticle(id: number, req?: ContentTransaction): Promise<{ doc: NativeArticle; state: ArticleState }> {
        const state = await this.state(id, req);
        if (!state) throw articleNotFound();
        const doc = await this.document(id, req);
        if (!doc) throw new Error("Article state references a missing Payload document");
        return { doc, state };
    }

    async versions(id: number, req?: ContentTransaction): Promise<NativeArticleVersion[]> {
        const result = await this.engine.localApi().findVersions<NativeArticleVersion>({ collection: ARTICLE_COLLECTION,
            ...nativeCollectionOptions, where: { parent: { equals: id } }, req, pagination: false, sort: "-id" });
        return result.docs;
    }

    async version(articleId: number, versionId: number, req?: ContentTransaction): Promise<NativeArticleVersion | undefined> {
        if (!articleIdExists(articleId) || !articleIdExists(versionId)) return undefined;
        return (await this.engine.localApi().findVersions<NativeArticleVersion>({ collection: ARTICLE_COLLECTION,
            ...nativeCollectionOptions, where: { and: [{ id: { equals: versionId } }, { parent: { equals: articleId } }] }, req, limit: 1 })).docs[0];
    }

    async requireVersion(articleId: number, versionId: number, req?: ContentTransaction): Promise<NativeArticleVersion> {
        const version = await this.version(articleId, versionId, req);
        if (!version) throw new GoneException("CONTENT_VERSION_REMOVED");
        return version;
    }

    async nextVersionNumber(articleId: number, req: ContentTransaction): Promise<number> {
        const [{ latest }] = await this.engine.queryTransaction<{ latest: number }>(req,
            "SELECT coalesce(max(version_version_number), 0)::int AS latest FROM _mosaic_articles_v WHERE parent_id = $1", [articleId]);
        return latest + 1;
    }

    async versionByNumber(articleId: number, versionNumber: number, req: ContentTransaction): Promise<NativeArticleVersion> {
        const { docs } = await this.engine.localApi().findVersions<NativeArticleVersion>({ collection: ARTICLE_COLLECTION,
            ...nativeCollectionOptions, where: { and: [{ parent: { equals: articleId } }, { "version.versionNumber": { equals: versionNumber } }] }, req, limit: 2 });
        if (docs.length !== 1) throw new Error("Expected one native article snapshot for the allocated version number");
        return docs[0];
    }
}
