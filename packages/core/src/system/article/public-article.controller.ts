import { Controller, ForbiddenException, Get, Header, Query, Param, NotFoundException, UnauthorizedException, ParseIntPipe } from "@nestjs/common";
import { ApiTags, ApiOperation, ApiResponse, ApiQuery } from "@nestjs/swagger";
import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalLanguageTag } from "@mosaic-base/site-contract";
import { matches } from "@mosaic-base/permission";
import { ArticleService } from "./article.service";
import { FindAllArticleDto } from "./dto/find-all-article.dto";
import { PublicArticleDetailDto } from "./dto/public-article-detail.dto";
import { PaginatedArticleListDto } from "./dto/paginated-article-list.dto";
import { ResultData } from "../../shared/utils/result";
import { AllowAnonymous } from "../../shared/decorators/allow-anonymous.decorator";
import { UserType } from "../../shared/enums/user.enum";
import { AuthService } from "../auth/auth.service";

@ApiTags("公开文章接口")
@Controller("public/articles")
@AllowAnonymous("external")
export class PublicArticleController {
    constructor(private readonly articleService: ArticleService, private readonly auth: AuthService) {}

    @Get()
    @ApiOperation({ summary: "获取已发布的文章列表（公开接口）" })
    @ApiResponse({ status: 200, description: "获取文章列表成功", type: PaginatedArticleListDto })
    @ApiQuery({ name: "page", required: false, description: "页码，默认为 1" })
    @ApiQuery({ name: "pageSize", required: false, description: "每页数量，默认为 10" })
    @ApiQuery({ name: "categoryCode", required: false, description: "分类标识符，支持查询子分类" })
    @ApiQuery({
        name: "categoryId",
        required: false,
        description: "分类ID（已废弃，请使用 categoryCode）",
        deprecated: true,
    })
    @ApiQuery({ name: "sortBy", required: false, description: "排序字段：publishedAt, updateDate, sortWeight" })
    @ApiQuery({ name: "sortOrder", required: false, description: "排序方向：ASC, DESC" })
    @ApiQuery({ name: "keyword", required: false, description: "搜索关键词" })
    @ApiQuery({ name: "language", required: false, description: "内容语言；缺省时取站点默认语言" })
    async findPublished(@Query() query: FindAllArticleDto) {
        // 强制只查询已发布的文章
        const publishedQuery = {
            ...query,
            status: "published",
        };

        const result = await this.articleService.findAllForPublic(publishedQuery);
        return ResultData.ok(result, "获取文章列表成功");
    }

    @Get("search")
    @ApiOperation({ summary: "搜索已发布的文章（公开接口）" })
    @ApiResponse({ status: 200, description: "搜索文章成功", type: PaginatedArticleListDto })
    @ApiQuery({ name: "keyword", required: true, description: "搜索关键词" })
    @ApiQuery({ name: "page", required: false, description: "页码，默认为 1" })
    @ApiQuery({ name: "pageSize", required: false, description: "每页数量，默认为 10" })
    @ApiQuery({ name: "categoryCode", required: false, description: "分类标识符" })
    @ApiQuery({
        name: "categoryId",
        required: false,
        description: "分类ID（已废弃，请使用 categoryCode）",
        deprecated: true,
    })
    async searchPublished(@Query("keyword") keyword: string, @Query() query: FindAllArticleDto) {
        // 强制只搜索已发布的文章
        const publishedQuery = {
            ...query,
            keyword,
            status: "published",
        };

        const result = await this.articleService.findAllForPublic(publishedQuery);
        return ResultData.ok(result, "搜索文章成功");
    }

    @Get("slug/:slug")
    @ApiOperation({ summary: "根据slug获取已发布文章详情（公开接口）" })
    @ApiResponse({ status: 200, description: "获取文章详情成功", type: PublicArticleDetailDto })
    @ApiResponse({ status: 404, description: "该语言下文章不存在或未发布" })
    @ApiQuery({ name: "language", required: false, description: "内容语言；缺省时取站点默认语言" })
    async findBySlug(@Param("slug") slug: string, @Query("language") language?: string) {
        try {
            const article = await this.articleService.findBySlugForPublic(slug, language);
            return ResultData.ok(article, "获取文章详情成功");
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw new NotFoundException("文章不存在或未发布");
            }
            throw error;
        }
    }

    /**
     * 授权预览：草稿/当前版本（M4）。需要有效 HMAC token（BFF 生成，MOSAIC_PREVIEW_SECRET）。
     * 缺少、错误、过期或主体不匹配的 token 返回 401。
     */
    @Get("preview/:id")
    @Header("Cache-Control", "private, no-store")
    @ApiOperation({ summary: "授权预览文章草稿（HMAC token，过期 1 小时）" })
    @ApiResponse({ status: 200, description: "草稿内容", type: PublicArticleDetailDto })
    @ApiResponse({ status: 401, description: "token 无效或过期" })
    @ApiResponse({ status: 403, description: "签发账号已失去预览权限" })
    @ApiResponse({ status: 404, description: "该语言下文章不存在" })
    @ApiResponse({ status: 410, description: "预览快照已清理" })
    @ApiQuery({ name: "token", required: true, description: "BFF 签发的预览 token" })
    @ApiQuery({ name: "language", required: false, description: "内容语言；缺省时取站点默认语言" })
    async preview(
        @Param("id", ParseIntPipe) id: number,
        @Query("token") token: string,
        @Query("language") language?: string,
    ) {
        if (!token) throw new UnauthorizedException("缺少预览 token");
        const payload = verifyPreviewToken(token);
        if (!payload) throw new UnauthorizedException("预览 token 无效或过期");
        if (String(id) !== payload.articleId || (language !== undefined && canonicalLanguageTag(language) !== payload.language)) throw new UnauthorizedException("预览 token 与文章不匹配");
        const actor = await this.auth.validateUser({ id: payload.actorId });
        if (!actor || (actor.type !== UserType.SUPER_ADMIN && !actor.perms?.some((held: string) => matches(held, "platform:content:read")))) {
            throw new ForbiddenException("预览权限已撤回");
        }
        const article = await this.articleService.findOneForPublicPreview(id, payload.versionId, payload.language, payload.promotion,
            { id: payload.metadata, actor: payload.actorId });
        return ResultData.ok(article, "授权预览成功");
    }

    @Get(":id")
    @ApiOperation({ summary: "根据ID获取已发布文章详情（公开接口）" })
    @ApiResponse({ status: 200, description: "获取文章详情成功", type: PublicArticleDetailDto })
    @ApiResponse({ status: 404, description: "该语言下文章不存在或未发布" })
    @ApiQuery({ name: "language", required: false, description: "内容语言；缺省时取站点默认语言" })
    async findOne(@Param("id") id: string, @Query("language") language?: string) {
        try {
            const article = await this.articleService.findOneForPublic(+id, language);
            return ResultData.ok(article, "获取文章详情成功");
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw new NotFoundException("文章不存在或未发布");
            }
            throw error;
        }
    }
}

/** 预览 token 与 mosaic-admin 的 createPreviewToken 对称。 */
function verifyPreviewToken(token: string): { actorId: string; articleId: string; versionId: number; language: string;
    promotion?: import("../promotion/promotion.service").PromotionPin | null; metadata?: string } | null {
    const secret = process.env.MOSAIC_PREVIEW_SECRET || (process.env.NODE_ENV !== "production" ? "mosaic-preview-dev" : "");
    if (!secret) return null;
    try {
        const dot = token.lastIndexOf(".");
        if (dot < 1) return null;
        const jsonB64 = token.slice(0, dot);
        const sig = token.slice(dot + 1);
        const json = Buffer.from(jsonB64, "base64url").toString("utf8");
        const expected = createHmac("sha256", secret).update(json).digest();
        if (!/^[A-Za-z0-9_-]{43}$/.test(sig)) return null;
        const actual = Buffer.from(sig, "base64url");
        if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return null;
        const payload = JSON.parse(json);
        if (payload.aud !== "article-preview" || typeof payload.articleId !== "string" || !/^[1-9][0-9]*$/.test(payload.articleId) || !Number.isSafeInteger(payload.versionId) || payload.versionId < 1 || typeof payload.language !== "string" || canonicalLanguageTag(payload.language) !== payload.language) return null;
        if (typeof payload.actorId !== "string" || !/^[1-9][0-9]*$/.test(payload.actorId) || !Number.isFinite(payload.expiresAt)) return null;
        if (Date.now() > payload.expiresAt) return null;
        if (payload.metadata != null && (typeof payload.metadata !== "string" || !/^[0-9a-f-]{36}$/.test(payload.metadata))) return null;
        return { actorId: payload.actorId, articleId: payload.articleId, versionId: payload.versionId, language: payload.language,
            promotion: payload.promotion, metadata: payload.metadata };
    } catch {
        return null;
    }
}
