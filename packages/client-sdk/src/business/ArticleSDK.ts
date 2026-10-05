/**
 * ArticleSDK - 文章 SDK（公开接口）
 * 用于获取和管理文章内容
 * 注意：所有接口均为公开接口，自动只返回已发布的文章，无需手动指定 status
 */

import { BaseHttpService } from '../http/BaseHttpService';

/**
 * 某篇文章在另一种语言下**已发布**的译文。
 * 译文的 slug 不要求与当前文章相同，生成 hreflang 或语言切换链接时必须用这里的 slug。
 */
export interface ArticleTranslation {
  language: string;
  slug: string;
}

export interface Article {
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
    config?: any;
    isBuiltIn?: boolean;
    sortWeight?: number;
    parentId?: number | null;
    createDate?: string;
    updateDate?: string;
  };
  tags?: string[];
  status: 'draft' | 'published' | 'archived';
  viewCount?: number;
  publishedAt?: string;
  createDate: string; // 注意：后端返回的是 createDate，不是 createdAt
  updateDate: string; // 注意：后端返回的是 updateDate，不是 updatedAt
  sortWeight?: number;
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string;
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
  tag?: string;
  status?: Article['status']; // 注意：公开接口会自动过滤为 published，此参数通常无需设置
  keyword?: string;
  sortBy?: 'publishedAt' | 'updateDate' | 'sortWeight'; // 注意：后端支持这三个字段
  sortOrder?: 'ASC' | 'DESC'; // 注意：必须使用大写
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
  private httpService: BaseHttpService;

  constructor(httpService: BaseHttpService = new BaseHttpService()) {
    this.httpService = httpService;
  }

  /**
   * 获取文章列表（公开接口）
   * 注意：自动只返回已发布的文章，无需手动指定 status='published'
   * @param query 查询条件
   */
  async list(query: ArticleListQuery = {}): Promise<ArticleListResponse> {
    try {
      const response = await this.httpService.get<{ data: ArticleListResponse }>(
        '/public/articles',
        { params: query }
      );

      return response.data || {
        items: [],
        total: 0,
        page: 1,
        pageSize: 10,
        totalPages: 0,
      };
    } catch (error) {
      console.error('Failed to get article list:', error);
      return {
        items: [],
        total: 0,
        page: 1,
        pageSize: 10,
        totalPages: 0,
      };
    }
  }

  /**
   * 获取单篇文章（通过 ID）
   * @param id 文章 ID
   * @param language 内容语言；不指定则不发送，由服务端按站点默认语言处理
   */
  async getById(id: string, language?: string): Promise<Article | null> {
    try {
      const response = await this.httpService.get<{ data: Article }>(
        `/public/articles/${id}`,
        language ? { params: { language } } : {}
      );

      return response.data || null;
    } catch (error) {
      console.error(`Failed to get article by id: ${id}`, error);
      return null;
    }
  }

  /**
   * 获取单篇文章（通过 slug）
   * @param slug 文章 slug
   * @param language 内容语言。slug 只在语言内唯一，同一个 slug 在不同语言下是不同文章，
   *                 所以需要多语言的调用方必须传；不指定则由服务端按站点默认语言处理。
   *                 某语言下没有该 slug 时返回 null，不会回退到另一种语言。
   */
  async getBySlug(slug: string, language?: string): Promise<Article | null> {
    try {
      const response = await this.httpService.get<{ data: Article }>(
        `/public/articles/slug/${slug}`,
        language ? { params: { language } } : {}
      );

      return response.data || null;
    } catch (error) {
      console.error(`Failed to get article by slug: ${slug}`, error);
      return null;
    }
  }

  // 推荐/热门/最新/计浏览量四个方法已移除：后端 public/articles 没有这些路由
  //（/recommended 还会被 @Get(":id") 当成 id 吞掉），要做得先在后端立项

  /**
   * 搜索文章
   * @param keyword 搜索关键词
   * @param options 搜索选项
   */
  async search(
    keyword: string,
    options: Partial<ArticleListQuery> = {}
  ): Promise<ArticleListResponse> {
    return this.list({
      ...options,
      keyword,
    });
  }
}

