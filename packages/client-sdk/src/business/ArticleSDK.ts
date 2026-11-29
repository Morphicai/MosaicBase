/**
 * ArticleSDK - 文章 SDK（公开接口）
 * 用于获取和管理文章内容
 * 注意：所有接口均为公开接口，自动只返回已发布的文章，无需手动指定 status
 */

import type { HttpReader } from "@mosaic-base/shell";

/**
 * 某篇文章在另一种语言下**已发布**的译文。
 * 译文的 slug 不要求与当前文章相同，生成 hreflang 或语言切换链接时必须用这里的 slug。
 */
export interface ArticleTranslation {
    language: string;
    slug: string;
}

export type PublishedPromotion = { title: string; body: string; actionLabel?: string; actionHref?: string; language: string };

export interface Article {
    promotion?: PublishedPromotion | null;
    id: string;
    title: string;
    slug: string;
    /** 文章语言，如 zh-CN / en-US。公开接口始终返回。 */
    language?: string;
    /** 其他语言下已发布的译文；只有详情接口返回，列表项没有。无则为空数组。 */
    translations?: ArticleTranslation[];
    summary?: string;
    content?: string; // 列表接口中可能没有 content
    coverImages?: string[]; // 注意：后端返回的是数组
    coverImage?: string; // 兼容性字段（通常取 coverImages[0]）
    author?: {
        id: string;
        name: string;
        avatar?: string;
    };
    category?: {
        id: string;
        name: string;
        code: string; // 后端返回包含 code 字段
        description?: string;
        translations?: import("@mosaic-base/site-contract").CategoryTranslations;
        icon?: string | null;
        extensions?: Record<string, string | number | boolean>;
        config?: any;
        isBuiltIn?: boolean;
        sortWeight?: number;
        parentId?: number | null;
        createDate?: string;
        updateDate?: string;
    };
    tags?: string[];
    status: "draft" | "published" | "archived";
    viewCount?: number;
    publishedAt?: string;
    createDate: string; // 注意：后端返回的是 createDate，不是 createdAt
    updateDate: string; // 注意：后端返回的是 updateDate，不是 updatedAt
    sortWeight?: number;
    seoTitle?: string;
    seoDescription?: string;
    seoKeywords?: string;
    extensions?: Record<string, string | number | boolean>;
}

export interface ArticleListQuery {
    /**
     * 内容语言。指定时作为请求参数发送；不指定则不发送，由服务端按站点默认语言处理。
     * SDK 不在客户端做语言回退：某语言没有的内容就是没有。
     */
    language?: string;
    page?: number;
    pageSize?: number;
    categoryId?: number; // 已废弃，推荐使用 categoryCode
    categoryCode?: string; // 分类标识符，支持查询子分类
    categoryScope?: "exact" | "tree"; // 默认 tree；exact 不含子分类
    tag?: string;
    status?: Article["status"]; // 注意：公开接口会自动过滤为 published，此参数通常无需设置
    keyword?: string;
    sortBy?: "publishedAt" | "updateDate" | "sortWeight"; // 注意：后端支持这三个字段
    sortOrder?: "ASC" | "DESC"; // 注意：必须使用大写
}

export interface ArticleListResponse {
    items: Article[]; // 注意：后端返回的数组在 items 字段中
    total: number;
    page: number;
    pageSize: number;
    totalPages: number;
}

/**
 * 文章 SDK
 */
export class ArticleSDK {
    constructor(
        private readonly httpService: HttpReader,
    ) {}

    /** Published list. Failures throw; an empty list always means a successful empty response. */
    async list(query: ArticleListQuery = {}): Promise<ArticleListResponse> {
        const response = await this.httpService.get<{
            code: number;
            data: ArticleListResponse;
        }>("/public/articles", { params: query });
        if (response?.code !== 200)
            throw Object.assign(
                new Error("Invalid public article response envelope"),
                { status: 502 },
            );
        const data = response?.data;
        if (
            !data ||
            !Array.isArray(data.items) ||
            !Number.isInteger(data.total) ||
            data.total < 0 ||
            !Number.isInteger(data.page) ||
            data.page < 1 ||
            !Number.isInteger(data.pageSize) ||
            data.pageSize < 1 ||
            !Number.isInteger(data.totalPages) ||
            data.totalPages < 0
        )
            throw new Error("Invalid public article list response");
        return { ...data, items: data.items.map(parseArticle) };
    }

    /** Only HTTP 404 means missing; language is never changed by the SDK. */
    getById(id: string, language?: string): Promise<Article | null> {
        return this.detail(
            `/public/articles/${encodeURIComponent(id)}`,
            language,
        );
    }

    getBySlug(slug: string, language?: string): Promise<Article | null> {
        return this.detail(
            `/public/articles/slug/${encodeURIComponent(slug)}`,
            language,
        );
    }

    private async detail(
        path: string,
        language?: string,
    ): Promise<Article | null> {
        try {
            const response = await this.httpService.get<{
                code: number;
                data: Article;
            }>(path, language ? { params: { language } } : {});
            if (response?.code !== 200)
                throw Object.assign(
                    new Error("Invalid public article response envelope"),
                    { status: 502 },
                );
            return parseArticle(response?.data);
        } catch (error) {
            if ((error as { status?: number })?.status === 404) return null;
            throw error;
        }
    }

    /** Explicit preview token; no visitor Cookie or shared authenticated client. */
    async getPreview(id: string, token: string, language: string): Promise<Article | null> {
        try {
            const response = await this.httpService.get<{ code: number; data: Article }>(`/public/articles/preview/${encodeURIComponent(id)}`, { params: { token, language } });
            if (response?.code !== 200 || !response.data || !response.data.status) throw new Error('Invalid preview response');
            return response.data;
        } catch (error) {
            if ([401, 403, 404].includes((error as { status?: number }).status || 0)) return null;
            throw error;
        }
    }

    search(
        keyword: string,
        options: Partial<ArticleListQuery> = {},
    ): Promise<ArticleListResponse> {
        return this.list({ ...options, keyword });
    }
}

function parseArticle(value: unknown): Article {
    if (!value || typeof value !== "object")
        throw new Error("Invalid public article response");
    const row = value as Article;
    if (
        !["string", "number"].includes(typeof row.id) ||
        !String(row.id) ||
        typeof row.title !== "string" ||
        typeof row.slug !== "string" ||
        row.status !== "published"
    )
        throw new Error("Invalid public article response");
    return {
        ...row,
        id: String(row.id),
        ...(row.category
            ? { category: { ...row.category, id: String(row.category.id) } }
            : {}),
    };
}
