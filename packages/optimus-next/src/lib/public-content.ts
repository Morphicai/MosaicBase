/**
 * 服务端取数：站点配置与已发布文章。
 *
 * 只给服务端组件用，直连 Gateway（沿用首页原有做法），不经浏览器侧的 SDK——SDK 基于 axios，
 * 不参与 Next 的请求级去重，也不便区分 404 与故障。契约类型与校验仍来自 `@optimus/site-contract`，
 * 文章类型来自 `@optimus/client-sdk`，URL 构造在两处各有"请求带语言"的测试。
 *
 * 两个约定贯穿本文件：
 *
 * 1. **404 与故障分开。** 详情读不到（HTTP 404）返回 `null`，页面据此 `notFound()`；
 *    网络错误与 5xx 抛出 `PublicContentError`，落到错误边界、返回 5xx。把"服务故障"
 *    渲染成"文章不存在"，会让搜索引擎把一次短暂故障当成页面已被删除。
 * 2. **语言必须进请求。** 语言作为查询参数发给后端，从不在本地回退到另一种语言：
 *    某语言下没有的内容就是没有。
 */
import { cache } from "react";
import { parseResolvedSiteConfig, type ResolvedSiteConfig } from "@optimus/site-contract";
import type { Article, ArticleListResponse } from "@optimus/client-sdk";

/** 请求超时：公开页面渲染不能被一个挂起的后端无限拖住。 */
const TIMEOUT_MS = 8000;

export class PublicContentError extends Error {
    constructor(
        message: string,
        /** 后端的 HTTP 状态；网络错误没有。 */
        public readonly status?: number,
    ) {
        super(message);
        this.name = "PublicContentError";
    }
}

/** 与 proxy、首页原有取数一致：优先 Gateway 地址，去掉末尾的 `/api`。 */
function gatewayUrl(): string {
    return (process.env.OPTIMUS_GATEWAY_URL || process.env.OPTIMUS_API_URL || "http://localhost:8084")
        .replace(/\/api\/?$/, "")
        .replace(/\/$/, "");
}

type Params = Record<string, string | number | undefined | null>;

function buildUrl(path: string, params: Params = {}): string {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        // 空值不发送：未指定的参数交给服务端的默认值，而不是发一个空字符串。
        if (value !== undefined && value !== null && value !== "") query.set(key, String(value));
    }
    const suffix = query.toString();
    return `${gatewayUrl()}/api${path}${suffix ? `?${suffix}` : ""}`;
}

/**
 * 取一个公开接口。返回 `{ status, data }`：
 * 2xx 且业务码 200 时 data 是载荷；其余 HTTP 状态原样带出，由调用方决定是 404 还是故障。
 * 网络错误与超时直接抛 `PublicContentError`。
 */
async function request(path: string, params?: Params): Promise<{ status: number; data: unknown }> {
    let response: Response;
    try {
        response = await fetch(buildUrl(path, params), {
            // 变更刷新即生效，草稿隔离也无需额外推理；代价是每次渲染都打后端，见 design D7。
            cache: "no-store",
            signal: AbortSignal.timeout(TIMEOUT_MS),
        });
    } catch (error) {
        throw new PublicContentError(`无法连接内容服务：${(error as Error).message}`);
    }
    if (!response.ok) return { status: response.status, data: null };
    const body = (await response.json().catch(() => null)) as { code?: number; data?: unknown } | null;
    if (!body || body.code !== 200) return { status: response.status === 200 ? 502 : response.status, data: null };
    return { status: 200, data: body.data };
}

/**
 * 路由参数里的 slug 可能已被百分号编码（非 ASCII 的 slug 尤其如此），也可能没有。
 * 先尝试解码再统一编码一次，避免二次编码。
 */
function normalizeSlug(slug: string): string {
    try {
        return encodeURIComponent(decodeURIComponent(slug));
    } catch {
        return encodeURIComponent(slug);
    }
}

/**
 * 站点配置（已按语言解析）。不指定语言得到默认语言，响应里的 `language` 即默认语言。
 * 站点没有启用该语言时后端返回 400，这里抛出——调用方（语言路由）应在此之前
 * 就用启用语言列表把无效语言挡成 404。
 */
export const getSite = cache(async (language?: string): Promise<ResolvedSiteConfig> => {
    const { status, data } = await request("/public/site", { language });
    if (status !== 200) throw new PublicContentError(`站点配置读取失败（HTTP ${status}）`, status);
    return parseResolvedSiteConfig(data);
});

/**
 * 站点默认语言。不指定语言取站点配置，响应里的 `language` 就是默认语言（与 proxy 的做法一致）。
 * 给 hreflang 的 `x-default` 用；与 `getSite` 共享按请求的缓存，不会多打后端。
 */
export async function getDefaultLanguage(): Promise<string> {
    return (await getSite()).language;
}

export interface ArticleListOptions {
  page?: number;
  pageSize?: number;
  categoryCode?: string;
  keyword?: string;
  /** 不指定则由后端按站点默认语言处理。 */
  language?: string;
}

/** 已发布文章列表，按发布时间倒序。 */
export async function getArticles({
  page = 1,
  pageSize = 12,
  categoryCode,
  keyword,
  language,
}: ArticleListOptions = {}): Promise<ArticleListResponse> {
  const { status, data } = await request("/public/articles", {
    page,
    pageSize,
    categoryCode,
    keyword,
    language,
    sortBy: "publishedAt",
    sortOrder: "DESC",
  });
  if (status !== 200) throw new PublicContentError(`文章列表读取失败（HTTP ${status}）`, status);
  return data as ArticleListResponse;
}

/**
 * 按 slug 读一篇已发布文章。不存在、已撤下、该语言下没有这篇译文，都是 `null`。
 * 只有故障才抛出。
 */
export const getArticle = cache(async (slug: string, language?: string): Promise<Article | null> => {
    const { status, data } = await request(`/public/articles/slug/${normalizeSlug(slug)}`, { language });
    if (status === 404) return null;
    if (status !== 200) throw new PublicContentError(`文章读取失败（HTTP ${status}）`, status);
    return data as Article;
});

/**
 * 站点配置，但语言没有启用时返回 `null` 而不是抛出。
 *
 * 给 `generateMetadata` 用：Next 会让页面的元信息与布局并行渲染，布局对未启用语言会
 * `notFound()`，元信息这边若在后端的 400 上先抛出，404 就会变成 500。其余失败（连不上、5xx、
 * 响应不合契约）照旧抛出——那是服务故障。
 */
export async function getEnabledSite(language: string): Promise<ResolvedSiteConfig | null> {
  try {
    return await getSite(language);
  } catch (error) {
    if (error instanceof PublicContentError && error.status === 400) return null;
    throw error;
  }
}

/**
 * 站点启用的语言里，真正有文案的那些（`copyMissing` 为 false）。
 * 首页与博客列表的 hreflang 只声明这些：没有文案的语言，页面内容是回退来的，不是该语言的页面。
 */
export async function getLanguagesWithCopy(enabledLanguages: string[]): Promise<string[]> {
  const sites = await Promise.all(enabledLanguages.map((language) => getSite(language)));
  return enabledLanguages.filter((_, index) => !sites[index].copyMissing);
}

/** 翻页上限：防止后端行为异常（如 totalPages 恒大）时无限循环。 */
const MAX_PAGES = 200;

/**
 * 某语言下**全部**已发布文章（列表项，不含译文列表）。
 *
 * 公开列表接口的 `pageSize` 没有上限，但这里用固定页大小一页页取，不依赖那个行为。
 * 超过翻页上限就抛出，**不返回被截断的结果**：一份缺了一半文章的 sitemap 比没有更糟，
 * 会让搜索引擎以为那些页面被撤下了。
 */
export async function getAllArticles(
  language: string,
  pageSize = 100,
  maxPages = MAX_PAGES,
): Promise<ArticleListResponse['items']> {
  const items: ArticleListResponse['items'] = [];
  for (let page = 1; ; page++) {
    if (page > maxPages) throw new PublicContentError(`文章数量超过 sitemap 的翻页上限（page limit ${maxPages}）`);
    const result = await getArticles({ page, pageSize, language });
    items.push(...result.items);
    if (page >= result.totalPages) return items;
  }
}
