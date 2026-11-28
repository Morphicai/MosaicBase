import { cleanArticleHtml, cleanCoverImages } from "./utils/content-safety";
import { containsPattern } from "./utils/like-pattern";
import { Injectable, Logger, NotFoundException, BadRequestException, ConflictException, GoneException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, Brackets, EntityManager, LessThanOrEqual } from "typeorm";
import { createHash, randomUUID } from "crypto";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleContentCommands } from "./article-content.commands";
import { ArticleContentReads } from "./article-content.reads";
import { CreateArticleDto } from "./dto/create-article.dto";
import { CreateTranslationDto } from "./dto/create-translation.dto";
import { UpdateArticleDto } from "./dto/update-article.dto";
import { FindAllArticleDto } from "./dto/find-all-article.dto";
import { ArticleTranslationSummaryDto, PaginatedArticleDto } from "./dto/paginated-article.dto";
import { PublicArticleDetailDto, PublicArticleTranslationDto } from "./dto/public-article-detail.dto";
import { PaginatedArticleListDto } from "./dto/paginated-article-list.dto";
import { ArticleListItemDto } from "./dto/article-list-item.dto";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleHttpCode } from "./enums/article-http-code.enum";
import { validateSlugFormat } from "./utils/slug-generator";
import { SiteService } from "../site/site.service";
import { FileCatalog } from "../oss/file-catalog.service";
import { StorageTransactions } from "../oss/storage-transaction.service";
import { ContentMutationDto, PublishContentDto } from "./dto/content-command.dto";
import { ContentWriteReceipt, ContentWriteResult } from "./entities/content-write-receipt.entity";
import { ArticleOperationLogEntity } from "./entities/article-operation-log.entity";
import { SiteEntity } from "../site/site.entity";
import { canonicalLanguageTag, defaultSiteConfig, parseSiteConfig } from "@mosaic-base/site-contract";

@Injectable()
export class ArticleService {
    private readonly logger = new Logger(ArticleService.name);

    constructor(
        @InjectRepository(ArticleEntity)
        private readonly articleRepository: Repository<ArticleEntity>,
        @InjectRepository(ArticleVersionEntity)
        private readonly versionRepository: Repository<ArticleVersionEntity>,
        @InjectRepository(CategoryEntity)
        private readonly categoryRepository: Repository<CategoryEntity>,
        private readonly siteService: SiteService,
        private readonly storageTransactions: StorageTransactions,
        private readonly fileCatalog: FileCatalog,
        @Optional() private readonly contentReads?: ArticleContentReads,
        @Optional() private readonly contentCommands?: ArticleContentCommands,
    ) {}

    /**
     * 解析并校验文章语言。
     *
     * 语言的合法取值来自站点配置声明的启用语言（`article-localization` spec：
     * 「取值取自站点配置声明的启用语言」），因此这里读站点而不是维护一份本地
     * 常量——那份常量会与站点配置漂移，且没有单一事实源。未传时取站点默认语言。
     */
    private async resolveLanguage(requested?: string): Promise<string> {
        const site = await this.siteService.get();
        const language = requested === undefined || requested === "" ? site.defaultLanguage : canonicalLanguageTag(requested);
        if (!language || !site.enabledLanguages.includes(language)) {
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_LANGUAGE_NOT_ENABLED,
                message: `语言 ${language ?? "无效"} 未在站点启用语言中声明`,
            });
        }
        return language;
    }

    /**
     * Create a new article with its first version
     */
    async create(input: CreateArticleDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.create(input, userId);
        if (input.metadataReferences !== undefined) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
        if (!input.title?.trim() || !input.content) throw new BadRequestException("ARTICLE_CONTENT_REQUIRED");
        if (input.extensions !== undefined) throw new BadRequestException("CONTENT_EXTENSIONS_UNAVAILABLE");
        return this.contentCommand("create", null, input, userId, manager => this.createDraft(manager, input, userId));
    }

    async createTranslation(sourceId: number, input: CreateTranslationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.createTranslation(sourceId, input, userId);
        const language = canonicalLanguageTag(input?.language);
        if (!Number.isSafeInteger(sourceId) || sourceId < 1 || !Number.isSafeInteger(input?.sourceVersionId) || input.sourceVersionId < 1 || !language) throw new BadRequestException("CONTENT_TRANSLATION_INPUT_REQUIRED");
        return this.contentCommand("create-translation", null, { ...input, language, sourceArticleId: sourceId }, userId, async manager => {
            const source = await manager.findOne(ArticleEntity, { id: sourceId, isDeleted: false });
            if (!source) throw new NotFoundException("ARTICLE_NOT_FOUND");
            const snapshot = await manager.findOne(ArticleVersionEntity, { id: input.sourceVersionId, articleId: sourceId });
            if (!snapshot) throw new NotFoundException("CONTENT_VERSION_NOT_FOUND");
            if (language === source.language) throw new BadRequestException("ARTICLE_TRANSLATION_LANGUAGE_REQUIRED");
            if (await manager.findOne(ArticleEntity, { translationGroup: source.translationGroup, language })) throw new ConflictException("ARTICLE_TRANSLATION_LANGUAGE_EXISTS");
            let slug = snapshot.publicationMeta.slug || null;
            if (slug && await manager.findOne(ArticleEntity, { slug, language })) {
                const suffix = "-" + language.split("-")[0];
                slug = slug.slice(0, 200 - suffix.length).replace(/-+$/, "") + suffix;
            }
            const { title, summary, content, coverImages, sortWeight } = snapshot;
            return this.createDraft(manager, { title, summary, content, coverImages, sortWeight, slug, categoryId: snapshot.publicationMeta.categoryId, language, translationGroup: source.translationGroup }, userId);
        });
    }

    private async createDraft(manager: EntityManager, input: Omit<CreateArticleDto, "commandId">, userId: string): Promise<ContentWriteResult> {
        const site = await this.siteForWrite(manager);
        const language = input.language === undefined ? site.defaultLanguage : canonicalLanguageTag(input.language);
        if (!language || !site.enabledLanguages.includes(language)) throw new BadRequestException("ARTICLE_LANGUAGE_NOT_ENABLED");
        if (!await manager.findOne(CategoryEntity, { id: input.categoryId })) throw new NotFoundException("CATEGORY_NOT_FOUND");
        if (input.slug?.trim() && await manager.findOne(ArticleEntity, { language, slug: input.slug.trim() })) throw new ConflictException("ARTICLE_SLUG_ALREADY_EXISTS");
        const translationGroup = input.translationGroup?.trim() || randomUUID();
        if (input.translationGroup && await manager.findOne(ArticleEntity, { translationGroup, language })) throw new ConflictException("ARTICLE_TRANSLATION_LANGUAGE_EXISTS");
        this.validateScheduledTime(input.scheduledAt);
        const article = await manager.save(ArticleEntity, manager.create(ArticleEntity, {
            slug: input.slug?.trim() || null, language, translationGroup, categoryId: input.categoryId, userId,
            editRevision: 1, status: "draft", scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null,
        }));
        await this.appendSnapshot(manager, article, input, userId);
        return this.writeResult(article);
    }

    /**
     * Find all articles with pagination, filtering, and sorting
     */
    async findAll(query: FindAllArticleDto): Promise<PaginatedArticleDto> {
        if (this.contentReads?.enabled) return this.contentReads.list(query);
        try {
            const {
                page = 1,
                pageSize = 10,
                categoryId,
                categoryCode,
                status,
                sortBy = "publishedAt",
                sortOrder = "DESC",
                keyword,
                language,
                translationGroup,
            } = query;

            const queryBuilder = this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoinAndSelect("article.currentVersion", "currentVersion");

            // 默认不显示已删除的文章
            queryBuilder.andWhere("article.isDeleted = :isDeleted", { isDeleted: false });

            // Filter by category (including subcategories)
            // Priority: categoryCode > categoryId (for backward compatibility)
            if (categoryCode || categoryId) {
                let category: CategoryEntity;

                if (categoryCode) {
                    // Query by category code (new approach)
                    category = await this.categoryRepository.findOne({
                        where: { code: categoryCode },
                        relations: ["children"],
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类标识 ${categoryCode} 不存在`,
                        });
                    }
                } else {
                    // Query by category ID (deprecated, for backward compatibility)
                    category = await this.categoryRepository.findOne({
                        where: { id: categoryId },
                        relations: ["children"],
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类 ID ${categoryId} 不存在`,
                        });
                    }
                }

                // Get all subcategory IDs recursively
                const categoryIds = await this.getAllSubcategoryIds(category.id);
                queryBuilder.andWhere("article.categoryId IN (:...categoryIds)", { categoryIds });
            }

            // Filter by status
            if (status) {
                queryBuilder.andWhere("article.status = :status", { status });
            }

            // 后台列表按需过滤：不传则各语言都列出（列表里有语言列）；
            // 公开列表的「缺省取站点默认语言」在 findAllForPublic 里，不在这里。
            if (language) {
                queryBuilder.andWhere("article.language = :language", { language });
            }
            if (translationGroup) {
                queryBuilder.andWhere("article.translationGroup = :translationGroup", { translationGroup });
            }

            // Search by keyword in title and content (search in version table)
            if (keyword) {
                queryBuilder.andWhere(
                    new Brackets((qb) => {
                        qb.where("currentVersion.title LIKE :keyword ESCAPE '!'", { keyword: containsPattern(keyword) }).orWhere(
                            "currentVersion.content LIKE :keyword ESCAPE '!'",
                            { keyword: containsPattern(keyword) },
                        );
                    }),
                );
            }

            // Apply sorting
            if (sortBy === "sortWeight") {
                queryBuilder.orderBy("currentVersion.sortWeight", sortOrder);
            } else if (sortBy === "publishedAt") {
                queryBuilder.orderBy("article.publishedAt", sortOrder);
            } else if (sortBy === "updateDate") {
                queryBuilder.orderBy("article.updateDate", sortOrder);
            }

            // Add secondary sort by ID for consistent ordering
            queryBuilder.addOrderBy("article.id", "DESC");

            // Get total count
            const total = await queryBuilder.getCount();

            // Apply pagination
            const skip = (page - 1) * pageSize;
            queryBuilder.skip(skip).take(pageSize);

            // Execute query
            const items = await queryBuilder.getMany();

            return {
                items: await this.attachTranslationSummaries(items),
                total,
                page,
                pageSize,
                totalPages: Math.ceil(total / pageSize),
            };
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw error;
            }
            this.logger.error(`Failed to find articles: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章列表失败");
        }
    }

    /**
     * 给后台列表的每一项补上「同译文组各语言的状态」。
     *
     * 一次查询取出本页所有译文组的全部成员，再在内存里按组分发，避免每行一次查询。
     * 这是后台视图，要显示草稿，所以与 `findPublishedTranslations`（只给 C 端、只含已发布）
     * 的可见性规则不同——两者不能互相替代，也不要把这里的结果暴露给公开接口。
     */
    private async attachTranslationSummaries<T extends ArticleEntity>(
        items: T[],
    ): Promise<Array<T & { translations: ArticleTranslationSummaryDto[] }>> {
        const groups = Array.from(new Set(items.map((item) => item.translationGroup).filter(Boolean)));
        const byGroup = new Map<string, ArticleTranslationSummaryDto[]>();
        if (groups.length) {
            const rows = await this.articleRepository
                .createQueryBuilder("article")
                .select(["article.id", "article.language", "article.status", "article.translationGroup"])
                .where("article.translationGroup IN (:...groups)", { groups })
                .andWhere("article.isDeleted = :isDeleted", { isDeleted: false })
                .orderBy("article.language", "ASC")
                .getMany();
            for (const row of rows) {
                const list = byGroup.get(row.translationGroup) ?? [];
                list.push({ id: row.id, language: row.language, status: row.status });
                byGroup.set(row.translationGroup, list);
            }
        }
        return items.map((item) => Object.assign(item, { translations: byGroup.get(item.translationGroup) ?? [] }));
    }

    /**
     * Find all articles for public API (without content field)
     * 专门用于公开接口的列表查询，不返回文章详细内容
     */
    async findAllForPublic(query: FindAllArticleDto): Promise<PaginatedArticleListDto> {
        if (this.contentReads?.enabled) return this.contentReads.listPublic(query);
        try {
            const {
                page = 1,
                pageSize = 10,
                categoryId,
                categoryCode,
                sortBy = "publishedAt",
                sortOrder = "DESC",
                keyword,
            } = query;

            // 列表只包含「所请求语言中已发布」的内容：语言是过滤条件，不是展示偏好。
            const language = await this.resolveLanguage(query.language);

            const queryBuilder = this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoin("article.publishedVersion", "publishedVersion")
                .addSelect([
                    "publishedVersion.id",
                    "publishedVersion.title",
                    "publishedVersion.summary",
                    "publishedVersion.coverImages",
                    "publishedVersion.sortWeight",
                    "publishedVersion.seoTitle",
                    "publishedVersion.seoDescription",
                    "publishedVersion.seoKeywords",
                ]);

            // 默认不显示已删除的文章
            queryBuilder.andWhere("article.isDeleted = :isDeleted", { isDeleted: false });
            queryBuilder.andWhere("article.language = :language", { language });

            // Public callers may opt out of including subcategories.
            if (categoryCode || categoryId) {
                let category: CategoryEntity;

                if (categoryCode) {
                    category = await this.categoryRepository.findOne({
                        where: { code: categoryCode },
                        relations: ["children"],
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类标识 ${categoryCode} 不存在`,
                        });
                    }
                } else {
                    category = await this.categoryRepository.findOne({
                        where: { id: categoryId },
                        relations: ["children"],
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类 ID ${categoryId} 不存在`,
                        });
                    }
                }

                const categoryIds = query.categoryScope === "exact" ? [category.id] : await this.getAllSubcategoryIds(category.id);
                queryBuilder.andWhere("article.categoryId IN (:...categoryIds)", { categoryIds });
            }

            queryBuilder.andWhere("article.status = :status", { status: "published" });
            queryBuilder.andWhere("article.publishedVersionId IS NOT NULL");

            // Search by keyword
            if (keyword) {
                queryBuilder.andWhere(
                    new Brackets((qb) => {
                        qb.where("publishedVersion.title LIKE :keyword ESCAPE '!'", { keyword: containsPattern(keyword) }).orWhere(
                            "publishedVersion.summary LIKE :keyword ESCAPE '!'",
                            { keyword: containsPattern(keyword) },
                        );
                    }),
                );
            }

            // Apply sorting
            if (sortBy === "sortWeight") {
                queryBuilder.orderBy("publishedVersion.sortWeight", sortOrder);
            } else if (sortBy === "publishedAt") {
                queryBuilder.orderBy("article.publishedAt", sortOrder);
            } else if (sortBy === "updateDate") {
                queryBuilder.orderBy("article.updateDate", sortOrder);
            }

            queryBuilder.addOrderBy("article.id", "DESC");

            // Get total count
            const total = await queryBuilder.getCount();

            // Apply pagination
            const skip = (page - 1) * pageSize;
            queryBuilder.skip(skip).take(pageSize);

            // Execute query
            const articles = await queryBuilder.getMany();

            // Transform to list item DTOs
            const items: ArticleListItemDto[] = articles.map((article) => ({
                id: article.id,
                slug: article.slug,
                language: article.language,
                status: "published",
                publishedAt: article.publishedAt,
                createDate: article.createDate,
                updateDate: article.updateDate,
                category: article.category,
                title: article.publishedVersion?.title || "",
                summary: article.publishedVersion?.summary || "",
                coverImages: article.publishedVersion?.coverImages || [],
                sortWeight: article.publishedVersion?.sortWeight || 0,
                seoTitle: article.publishedVersion?.seoTitle || "",
                seoDescription: article.publishedVersion?.seoDescription || "",
                seoKeywords: article.publishedVersion?.seoKeywords || "",
            }));

            return {
                items,
                total,
                page,
                pageSize,
                totalPages: Math.ceil(total / pageSize),
            };
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to find articles for public: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章列表失败");
        }
    }

    /**
     * Find article by ID (internal use, no access control)
     */
    async findOne(id: number): Promise<ArticleEntity> {
        if (this.contentReads?.enabled) return this.contentReads.findOne(id);
        try {
            const article = await this.articleRepository.findOne({
                where: { id },
                relations: ["category", "currentVersion", "publishedVersion", "versions"],
            });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 ID ${id} 不存在`,
                });
            }

            return article;
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw error;
            }
            this.logger.error(`Failed to find article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章详情失败");
        }
    }

    /**
     * Find article by ID for public API (flattened structure, no version concept)
     * 专门用于公开接口，返回扁平化的数据结构，隐藏版本概念
     */
    async findOneForPublic(id: number, requestedLanguage?: string): Promise<PublicArticleDetailDto> {
        if (this.contentReads?.enabled) return this.contentReads.findPublic({ id }, requestedLanguage);
        try {
            // 语言不是展示偏好而是过滤条件：该语言没有已发布译文就返回 404，
            // 绝不用另一种语言填充（design.md D4）。
            const language = await this.resolveLanguage(requestedLanguage);
            // 只加载当前版本，不加载所有版本
            const article = await this.articleRepository.findOne({
                where: { id, language },
                relations: ["category", "publishedVersion"],
            });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 ID ${id} 不存在`,
                });
            }

            // 只返回已发布的文章
            if (article.status !== "published" || article.isDeleted) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: "文章不存在或未发布",
                });
            }

            // 确保有当前版本
            if (!article.publishedVersion) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: "文章版本不存在",
                });
            }

            // 将版本数据扁平化到文章对象中
            const dto: PublicArticleDetailDto = {
                id: article.id,
                slug: article.slug,
                language: article.language,
                translations: await this.findPublishedTranslations(article),
                status: "published",
                publishedAt: article.publishedAt,
                category: article.category,
                title: article.publishedVersion.title,
                summary: article.publishedVersion.summary,
                content: article.publishedVersion.content,
                coverImages: article.publishedVersion.coverImages || [],
                sortWeight: article.publishedVersion.sortWeight,
                seoTitle: article.publishedVersion.seoTitle || "",
                seoDescription: article.publishedVersion.seoDescription || "",
                seoKeywords: article.publishedVersion.seoKeywords || "",
                createDate: article.createDate,
                updateDate: article.updateDate,
            };

            return dto;
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to find article for public ${id}: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章详情失败");
        }
    }

    /**
     * Search articles with relevance scoring
     */
    async search(keyword: string, query: FindAllArticleDto): Promise<PaginatedArticleDto> {
        if (this.contentReads?.enabled) return this.contentReads.list({ ...query, keyword });
        try {
            if (!keyword || keyword.trim().length === 0) {
                return this.findAll(query);
            }

            const { page = 1, pageSize = 10, categoryId, categoryCode, status, sortOrder = "DESC" } = query;

            // Build query with relevance scoring
            const queryBuilder = this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoinAndSelect("article.currentVersion", "currentVersion");

            // Filter by category if specified
            // Priority: categoryCode > categoryId (for backward compatibility)
            if (categoryCode || categoryId) {
                let category: CategoryEntity;

                if (categoryCode) {
                    category = await this.categoryRepository.findOne({
                        where: { code: categoryCode },
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类标识 ${categoryCode} 不存在`,
                        });
                    }
                } else {
                    category = await this.categoryRepository.findOne({
                        where: { id: categoryId },
                    });

                    if (!category) {
                        throw new NotFoundException({
                            code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                            message: `分类 ID ${categoryId} 不存在`,
                        });
                    }
                }

                const categoryIds = await this.getAllSubcategoryIds(category.id);
                queryBuilder.andWhere("article.categoryId IN (:...categoryIds)", { categoryIds });
            }

            // Filter by status if specified
            if (status) {
                queryBuilder.andWhere("article.status = :status", { status });
            }

            // Search in title and content with relevance scoring
            const searchTerm = containsPattern(keyword);
            queryBuilder.andWhere(
                new Brackets((qb) => {
                    qb.where("currentVersion.title LIKE :searchTerm ESCAPE '!'", { searchTerm })
                        .orWhere("currentVersion.content LIKE :searchTerm ESCAPE '!'", { searchTerm })
                        .orWhere("currentVersion.summary LIKE :searchTerm ESCAPE '!'", { searchTerm });
                }),
            );

            // Add relevance scoring (title matches are more relevant than content matches)
            queryBuilder.addSelect(
                `(
                    CASE 
                        WHEN currentVersion.title LIKE :exactMatch ESCAPE '!' THEN 100
                        WHEN currentVersion.title LIKE :searchTerm ESCAPE '!' THEN 50
                        WHEN currentVersion.summary LIKE :searchTerm ESCAPE '!' THEN 30
                        WHEN currentVersion.content LIKE :searchTerm ESCAPE '!' THEN 10
                        ELSE 0
                    END
                )`,
                "relevance",
            );
            queryBuilder.setParameter("exactMatch", containsPattern(keyword));

            // Sort by relevance first, then by other criteria
            queryBuilder.orderBy("relevance", sortOrder as "ASC" | "DESC");
            queryBuilder.addOrderBy("article.publishedAt", "DESC");

            // Get total count
            const total = await queryBuilder.getCount();

            // Apply pagination
            const skip = (page - 1) * pageSize;
            queryBuilder.skip(skip).take(pageSize);

            // Execute query
            const items = await queryBuilder.getMany();

            return {
                items,
                total,
                page,
                pageSize,
                totalPages: Math.ceil(total / pageSize),
            };
        } catch (error) {
            this.logger.error(`Failed to search articles: ${error.message}`, error.stack);
            throw new BadRequestException("搜索文章失败");
        }
    }

    /**
     * Find article by slug (internal use, no access control)
     */
    async findBySlug(slug: string): Promise<ArticleEntity> {
        if (this.contentReads?.enabled) return this.contentReads.findBySlug(slug);
        try {
            const article = await this.articleRepository.findOne({
                where: { slug },
                relations: ["category", "currentVersion", "publishedVersion"],
            });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 slug '${slug}' 不存在`,
                });
            }

            return article;
        } catch (error) {
            if (error instanceof NotFoundException) {
                throw error;
            }
            this.logger.error(`Failed to find article by slug ${slug}: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章详情失败");
        }
    }

    /**
     * 该文章在其他语言下**已发布**的译文（语言 + slug）。
     *
     * 可见性判据必须与公开详情完全一致：已发布、未删除、且有已发布版本。
     * 这是个安全边界——任何一项放宽，都会让访客通过 hreflang 或语言切换链接
     * 得知一篇尚未公开的译文存在。因此这里复用同样的三个条件，而不是自己另写一套。
     * 不返回译文组标识：它是内部标识，C 端只需要结果。
     */
    private async findPublishedTranslations(article: ArticleEntity): Promise<PublicArticleTranslationDto[]> {
        if (!article.translationGroup) return [];
        const rows = await this.articleRepository
            .createQueryBuilder("article")
            .select(["article.id", "article.language", "article.slug"])
            .where("article.translationGroup = :group", { group: article.translationGroup })
            .andWhere("article.id != :id", { id: article.id })
            .andWhere("article.status = :status", { status: "published" })
            .andWhere("article.isDeleted = :isDeleted", { isDeleted: false })
            .andWhere("article.publishedVersionId IS NOT NULL")
            .orderBy("article.language", "ASC")
            .getMany();
        return rows.map((row) => ({ language: row.language, slug: row.slug }));
    }

    /**
     * Find article by slug for public API (flattened structure, no version concept)
     * 专门用于公开接口，返回扁平化的数据结构，隐藏版本概念
     */
    async findBySlugForPublic(slug: string, requestedLanguage?: string): Promise<PublicArticleDetailDto> {
        if (this.contentReads?.enabled) return this.contentReads.findPublic({ slug }, requestedLanguage);
        try {
            // slug 的语言内唯一性意味着同一个 slug 在不同语言下是不同文章，
            // 因此这里必须带上语言条件，否则会取到另一种语言的译文。
            const language = await this.resolveLanguage(requestedLanguage);
            // 只加载当前版本，不加载所有版本
            const article = await this.articleRepository.findOne({
                where: { slug, language },
                relations: ["category", "publishedVersion"],
            });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 slug '${slug}' 不存在`,
                });
            }

            // 只返回已发布的文章
            if (article.status !== "published" || article.isDeleted) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: "文章不存在或未发布",
                });
            }

            // 确保有当前版本
            if (!article.publishedVersion) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: "文章版本不存在",
                });
            }

            // 将版本数据扁平化到文章对象中
            const dto: PublicArticleDetailDto = {
                id: article.id,
                slug: article.slug,
                language: article.language,
                translations: await this.findPublishedTranslations(article),
                status: "published",
                publishedAt: article.publishedAt,
                category: article.category,
                title: article.publishedVersion.title,
                summary: article.publishedVersion.summary,
                content: article.publishedVersion.content,
                coverImages: article.publishedVersion.coverImages || [],
                sortWeight: article.publishedVersion.sortWeight,
                seoTitle: article.publishedVersion.seoTitle || "",
                seoDescription: article.publishedVersion.seoDescription || "",
                seoKeywords: article.publishedVersion.seoKeywords || "",
                createDate: article.createDate,
                updateDate: article.updateDate,
            };

            return dto;
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to find article by slug for public ${slug}: ${error.message}`, error.stack);
            throw new BadRequestException("查询文章详情失败");
        }
    }

    /**
     * 授权预览：按文章ID和签名快照读取，不随current指针变化。token 已由 controller 的 verifyPreviewToken 校验。
     * 不要求已发布；正文和publicationMeta来自指定快照，translations仅列已发布译文。
     * 匿名访问/未带 token 都被 controller 拦住，这里只做数据查询。
     */
    async pinPromotionForPreview(id: number, versionId: number, language?: string) {
        if (this.contentReads?.enabled) return this.contentReads.pinPromotion(id, versionId);
        await this.findOneForPublicPreview(id, versionId, await this.resolveLanguage(language));
        return null;
    }

    async pinForPreview(id: number, versionId: number, actor: string, language?: string) {
        if (this.contentReads?.enabled) return this.contentReads.pinForPreview(id, versionId, actor);
        await this.findOneForPublicPreview(id, versionId, await this.resolveLanguage(language));
        return { pin: null, metadata: null };
    }

    async findOneForPublicPreview(id: number, versionId: number, requestedLanguage: string, pin?: import("../promotion/promotion.service").PromotionPin | null,
        metadata?: import("./article-content.reads").ArticleMetadataPin): Promise<PublicArticleDetailDto> {
        if (this.contentReads?.enabled) return this.contentReads.preview(id, versionId, requestedLanguage, pin, metadata);
        const language = await this.resolveLanguage(requestedLanguage);
        const article = await this.articleRepository.findOne({
            where: { id, language },
            relations: ["category"],
        });

        if (!article || article.isDeleted) {
            throw new NotFoundException({ code: ArticleHttpCode.ARTICLE_NOT_FOUND, message: `文章 ID ${id} 不存在` });
        }
        const version = await this.versionRepository.findOne({ id: versionId, articleId: id });
        if (!version) throw new GoneException("CONTENT_VERSION_REMOVED");

        const meta = version.publicationMeta;
        const category = await this.categoryRepository.findOne({ where: { id: meta.categoryId } });
        const dto: PublicArticleDetailDto = {
            id: article.id,
            slug: meta.slug ?? article.slug,
            language: article.language,
            translations: await this.findPublishedTranslations(article),
            status: version.status,
            publishedAt: article.publishedAt,
            category,
            title: version.title,
            summary: version.summary,
            content: version.content,
            coverImages: version.coverImages || [],
            sortWeight: version.sortWeight,
            seoTitle: version.seoTitle || "",
            seoDescription: version.seoDescription || "",
            seoKeywords: version.seoKeywords || "",
            createDate: article.createDate,
            updateDate: article.updateDate,
        };
        return dto;
    }

    /**
     * Update article by creating a new version
     */
    async update(id: number, input: UpdateArticleDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.update(id, input, userId);
        if (input.metadataReferences !== undefined) throw new BadRequestException("CONTENT_REFERENCES_UNAVAILABLE");
        if (typeof input.title === "string" && !input.title.trim()) throw new BadRequestException("ARTICLE_CONTENT_REQUIRED");
        if (input.content === "") throw new BadRequestException("ARTICLE_CONTENT_REQUIRED");
        if (input.extensions !== undefined) throw new BadRequestException("CONTENT_EXTENSIONS_UNAVAILABLE");
        return this.contentCommand("save", id, input, userId, async (manager, article) => {
            if (input.language !== undefined && canonicalLanguageTag(input.language) !== article.language) throw new BadRequestException("ARTICLE_LANGUAGE_IMMUTABLE");
            if (input.translationGroup !== undefined && input.translationGroup !== article.translationGroup) throw new BadRequestException("ARTICLE_GROUP_IMMUTABLE");
            if (input.scheduledAt !== undefined) {
                this.validateScheduledTime(input.scheduledAt);
                article.scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
                await manager.update(ArticleEntity, id, { scheduledAt: article.scheduledAt });
            }
            await this.appendSnapshot(manager, article, input, userId);
            return this.writeResult(article);
        });
    }

    /**
     * Publish an article
     */
    async publish(id: number, input: PublishContentDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.publish(id, input, userId);
        if (!Number.isSafeInteger(input?.versionId) || input.versionId < 1) throw new BadRequestException("CONTENT_VERSION_REQUIRED");
        return this.contentCommand("publish", id, input, userId, async (manager, article) => {
            if (Number(article.currentVersionId) !== input.versionId) throw new ConflictException({ code: "CONTENT_VERSION_CONFLICT", message: "CONTENT_VERSION_CONFLICT", currentRevision: article.editRevision - 1 });
            const version = article.currentVersion;
            if (!version?.publicationMeta?.slug) throw new BadRequestException("ARTICLE_SLUG_REQUIRED");
            await this.checkSnapshot(manager, article, version);
            await manager.update(ArticleEntity, id, { status: "published", publishedAt: article.publishedAt || new Date(), publishedVersionId: version.id, slug: version.publicationMeta.slug, categoryId: version.publicationMeta.categoryId });
            await manager.update(ArticleVersionEntity, version.id, { status: "published" });
            article.status = "published"; article.publishedVersionId = version.id;
            return this.writeResult(article);
        });
    }

    /**
     * Archive an article
     */
    async archive(id: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.archive(id, input, userId);
        return this.contentCommand("archive", id, input, userId, async (manager, article) => {
            await manager.update(ArticleEntity, id, { status: "archived", scheduledAt: null });
            article.status = "archived";
            return this.writeResult(article);
        });
    }

    /**
     * Get article statistics
     */
    async getStats(): Promise<any> {
        if (this.contentReads?.enabled) return this.contentReads.getStats();
        try {
            const total = await this.articleRepository.count();
            const draftCount = await this.articleRepository.count({ where: { status: "draft" } });
            const publishedCount = await this.articleRepository.count({ where: { status: "published" } });
            const archivedCount = await this.articleRepository.count({ where: { status: "archived" } });

            return {
                total,
                draft: draftCount,
                published: publishedCount,
                archived: archivedCount,
            };
        } catch (error) {
            this.logger.error(`Failed to get article stats: ${error.message}`, error.stack);
            throw new BadRequestException("获取文章统计信息失败");
        }
    }

    /**
     * Delete an article
     * - 已发布的文章：软删除（标记为删除，保留数据和操作记录）
     * - 草稿文章：硬删除（物理删除）
     */
    async remove(id: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.remove(id, input, userId);
        return this.contentCommand("delete", id, input, userId, async (manager, article) => {
            const result = { ...this.writeResult(article), available: false };
            if (article.publishedAt || article.publishedVersionId || article.status === "published") {
                await manager.update(ArticleEntity, id, { isDeleted: true, deletedAt: new Date(), deletedBy: userId });
            } else await this.deleteContent(manager, article);
            return result;
        });
    }

    /**
     * Find all deleted articles
     */
    async findDeleted(query: FindAllArticleDto): Promise<PaginatedArticleDto> {
        if (this.contentReads?.enabled) return this.contentReads.list(query, true);
        try {
            const { page = 1, pageSize = 10, sortBy = "deletedAt", sortOrder = "DESC", keyword } = query;

            const queryBuilder = this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoinAndSelect("article.currentVersion", "currentVersion");

            // 只显示已删除的文章
            queryBuilder.andWhere("article.isDeleted = :isDeleted", { isDeleted: true });

            // Search by keyword
            if (keyword) {
                queryBuilder.andWhere("(currentVersion.title LIKE :keyword ESCAPE '!' OR currentVersion.content LIKE :keyword ESCAPE '!')", {
                    keyword: containsPattern(keyword),
                });
            }

            // Apply sorting
            if (sortBy === "deletedAt") {
                queryBuilder.orderBy("article.deletedAt", sortOrder as "ASC" | "DESC");
            } else if (sortBy === "publishedAt") {
                queryBuilder.orderBy("article.publishedAt", sortOrder as "ASC" | "DESC");
            }

            // Add secondary sort by ID
            queryBuilder.addOrderBy("article.id", "DESC");

            // Get total count
            const total = await queryBuilder.getCount();

            // Apply pagination
            const skip = (page - 1) * pageSize;
            queryBuilder.skip(skip).take(pageSize);

            // Execute query
            const items = await queryBuilder.getMany();

            return {
                items,
                total,
                page,
                pageSize,
                totalPages: Math.ceil(total / pageSize),
            };
        } catch (error) {
            this.logger.error(`Failed to find deleted articles: ${error.message}`, error.stack);
            throw new BadRequestException("查询已删除文章列表失败");
        }
    }

    /**
     * Restore a soft-deleted article
     */
    async restore(id: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.restore(id, input, userId);
        return this.contentCommand("restore", id, input, userId, async (manager, article) => {
            if (!article.isDeleted) throw new BadRequestException("ARTICLE_NOT_DELETED");
            if (article.currentVersion) await this.checkSnapshot(manager, article, article.currentVersion);
            if (article.publishedVersionId) {
                const published = await manager.findOne(ArticleVersionEntity, { id: article.publishedVersionId, articleId: id });
                if (!published) throw new GoneException("CONTENT_VERSION_REMOVED");
                await this.checkSnapshot(manager, article, published);
            }
            await manager.update(ArticleEntity, id, { isDeleted: false, deletedAt: null, deletedBy: null });
            article.isDeleted = false;
            return this.writeResult(article);
        }, true);
    }

    /**
     * Check if an article can be permanently deleted
     */
    async canPermanentlyDelete(id: number): Promise<{ canDelete: boolean; reason?: string }> {
        if (this.contentCommands?.enabled) return this.contentCommands.canPermanentlyDelete(id);
        try {
            const article = await this.articleRepository.findOne({ where: { id } });

            if (!article) {
                return { canDelete: false, reason: "文章不存在" };
            }

            if (!article.isDeleted) {
                return { canDelete: false, reason: "文章未被删除，请先删除文章" };
            }

            const hasBeenPublished = article.publishedAt !== null || article.publishedVersionId !== null;
            if (hasBeenPublished) {
                return { canDelete: false, reason: "已发布过的文章不支持永久删除，需要保留操作记录" };
            }

            return { canDelete: true };
        } catch (error) {
            this.logger.error(`Failed to check if article ${id} can be permanently deleted: ${error.message}`);
            return { canDelete: false, reason: "检查失败" };
        }
    }

    /**
     * Permanently delete a soft-deleted article
     * Only for articles that are already soft-deleted and have never been published
     */
    async permanentlyDelete(id: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.permanentlyDelete(id, input, userId);
        return this.contentCommand("permanent-delete", id, input, userId, async (manager, article) => {
            if (!article.isDeleted || article.publishedAt || article.publishedVersionId) throw new BadRequestException("ARTICLE_PERMANENT_DELETE_FORBIDDEN");
            const result = { ...this.writeResult(article), available: false };
            await this.deleteContent(manager, article);
            return result;
        }, true);
    }

    // Helper methods

    async restoreSnapshot(id: number, versionId: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.restoreSnapshot(id, versionId, input, userId);
        return this.contentCommand("restore-snapshot", id, { ...input, versionId }, userId, async (manager, article) => {
            const source = await manager.findOne(ArticleVersionEntity, { id: versionId, articleId: id });
            if (!source) throw new NotFoundException("CONTENT_VERSION_NOT_FOUND");
            const { title, summary, content, coverImages, sortWeight, seoTitle, seoDescription, seoKeywords } = source;
            await this.appendSnapshot(manager, article, { title, summary, content, coverImages, sortWeight, seoTitle, seoDescription, seoKeywords, slug: source.publicationMeta.slug, categoryId: source.publicationMeta.categoryId }, userId);
            return this.writeResult(article);
        });
    }

    async removeSnapshot(id: number, versionId: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.removeSnapshot(id, versionId, input, userId);
        return this.contentCommand("remove-snapshot", id, { ...input, versionId }, userId, async (manager, article) => {
            const version = await manager.findOne(ArticleVersionEntity, { id: versionId, articleId: id });
            if (!version) throw new NotFoundException("CONTENT_VERSION_NOT_FOUND");
            if ([Number(article.currentVersionId), Number(article.publishedVersionId)].includes(versionId)) throw new ConflictException("CONTENT_VERSION_REFERENCED");
            await manager.delete(ArticleVersionEntity, { id: versionId, articleId: id });
            return this.writeResult(article);
        });
    }

    async removeDraftSnapshots(id: number, input: ContentMutationDto, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.removeDraftSnapshots(id, input, userId);
        return this.contentCommand("remove-draft-snapshots", id, input, userId, async (manager, article) => {
            const versions = await manager.find(ArticleVersionEntity, { where: { articleId: id, status: "draft", isCurrent: false } });
            const ids = versions.filter(version => Number(version.id) !== Number(article.publishedVersionId)).map(version => version.id);
            if (ids.length) await manager.delete(ArticleVersionEntity, ids);
            return this.writeResult(article);
        });
    }

    private writeResult(article: ArticleEntity): ContentWriteResult {
        return { id: Number(article.id), versionId: article.currentVersionId ? Number(article.currentVersionId) : null, editRevision: article.editRevision,
            publishedVersionId: article.publishedVersionId ? Number(article.publishedVersionId) : null, language: article.language,
            translationGroup: article.translationGroup, status: article.status, available: !article.isDeleted };
    }

    private async contentCommand(kind: string, id: number | null, input: any, actor: string,
        work: (manager: EntityManager, article?: ArticleEntity) => Promise<ContentWriteResult>, deleted = false): Promise<ContentWriteResult> {
        if (typeof actor !== "string" || !actor || actor.length > 64 || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(input?.commandId || "")) throw new BadRequestException("CONTENT_COMMAND_REQUIRED");
        if (id !== null && (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 1 || input.expectedRevision >= 2147483647)) throw new BadRequestException("CONTENT_REVISION_REQUIRED");
        const canonical = (value: any): any => Array.isArray(value) ? value.map(canonical) : value && typeof value === "object" ? Object.fromEntries(Object.keys(value).filter(key => value[key] !== undefined && key !== "commandId").sort().map(key => [key, canonical(value[key])])) : value;
        const fingerprint = createHash("sha256").update(JSON.stringify([kind, id, canonical(input)])).digest("hex"), commandId = input.commandId.toLowerCase();
        return this.storageTransactions.run(async manager => {
            const receipts = manager.getRepository(ContentWriteReceipt), now = Date.now();
            const expired = await receipts.find({ where: { expiresAt: LessThanOrEqual(now) }, take: 100 });
            if (expired.length) await receipts.delete(expired.map(row => row.receiptId));
            const previous = await receipts.findOne({ actorId: actor, commandId });
            if (previous) {
                if (previous.fingerprint !== fingerprint) throw new ConflictException("CONTENT_COMMAND_CONFLICT");
                const current = await manager.findOne(ArticleEntity, previous.result.id);
                const available = !!current && !current.isDeleted && (!previous.result.versionId || !!await manager.findOne(ArticleVersionEntity, { id: previous.result.versionId, articleId: previous.result.id }));
                return { ...previous.result, available };
            }
            let article: ArticleEntity;
            if (id !== null) {
                article = await manager.findOne(ArticleEntity, { where: { id }, relations: ["currentVersion"] });
                if (!article || (article.isDeleted && !deleted)) throw new NotFoundException("ARTICLE_NOT_FOUND");
                const result = await manager.createQueryBuilder().update(ArticleEntity).set({ editRevision: input.expectedRevision + 1 })
                    .where("id = :id AND edit_revision = :revision", { id, revision: input.expectedRevision }).execute();
                if (result.affected !== 1) throw new ConflictException({ code: "CONTENT_REVISION_CONFLICT", message: "CONTENT_REVISION_CONFLICT", currentRevision: article.editRevision });
                article.editRevision = input.expectedRevision + 1;
            }
            const result = await work(manager, article);
            await receipts.insert({ receiptId: randomUUID(), actorId: actor, commandId, fingerprint, result, expiresAt: now + 24 * 60 * 60 * 1000 });
            return result;
        }).catch(error => {
            const code = error?.driverError?.code || error?.code;
            if (["ER_DUP_ENTRY", "SQLITE_CONSTRAINT_UNIQUE", "SQLITE_CONSTRAINT_PRIMARYKEY"].includes(code)) throw new ConflictException("CONTENT_IDENTITY_CONFLICT");
            throw error;
        });
    }

    private async siteForWrite(manager: EntityManager) {
        const row = await manager.findOne(SiteEntity, { key: "main" });
        return parseSiteConfig(row?.config || defaultSiteConfig(process.env.SITE_PUBLIC_URL || "http://localhost:8086"));
    }

    private async checkSnapshot(manager: EntityManager, article: ArticleEntity, version: Pick<ArticleVersionEntity, "publicationMeta" | "content" | "coverImages">): Promise<CategoryEntity> {
        const site = await this.siteForWrite(manager);
        if (!site.enabledLanguages.includes(article.language)) throw new BadRequestException("ARTICLE_LANGUAGE_NOT_ENABLED");
        const meta = version.publicationMeta;
        const category = await manager.findOne(CategoryEntity, { id: meta.categoryId });
        if (!category) throw new NotFoundException("CATEGORY_NOT_FOUND");
        if (meta.slug) {
            if (!validateSlugFormat(meta.slug)) throw new BadRequestException("INVALID_SLUG_FORMAT");
            const occupied = await manager.findOne(ArticleEntity, { language: article.language, slug: meta.slug });
            if (occupied && Number(occupied.id) !== Number(article.id)) throw new ConflictException("ARTICLE_SLUG_ALREADY_EXISTS");

        }
        await this.validateCoverImages(version.coverImages, category);
        await this.fileCatalog.validateContentReferences(version.content, version.coverImages, manager);
        return category;
    }

    private async appendSnapshot(manager: EntityManager, article: ArticleEntity, input: any, userId: string): Promise<void> {
        const old = article.currentVersion;
        const fields = ["title", "summary", "content", "coverImages", "sortWeight", "seoTitle", "seoDescription", "seoKeywords"];
        const values: any = Object.fromEntries(fields.map(key => [key, input[key] !== undefined ? input[key] : old?.[key]]));
        if (typeof values.title !== "string" || !values.title.trim() || typeof values.content !== "string") throw new BadRequestException("ARTICLE_CONTENT_REQUIRED");
        values.summary = values.summary?.trim() || null; values.content = cleanArticleHtml(values.content);
        values.coverImages = cleanCoverImages(values.coverImages || []); values.sortWeight = values.sortWeight ?? 0;
        for (const key of ["seoTitle", "seoDescription", "seoKeywords"]) values[key] = values[key]?.trim() || null;
        const publicationMeta = { slug: input.slug !== undefined ? input.slug?.trim() || null : old?.publicationMeta.slug || null, categoryId: input.categoryId ?? old?.publicationMeta.categoryId ?? article.categoryId };
        const category = await this.checkSnapshot(manager, article, { ...values, publicationMeta });
        const latest = await manager.findOne(ArticleVersionEntity, { where: { articleId: article.id }, order: { versionNumber: "DESC" } });
        await this.enforceVersionLimit(article.id, category, manager);
        const version = await manager.save(ArticleVersionEntity, manager.create(ArticleVersionEntity, { ...values, articleId: article.id, publicationMeta, versionNumber: (latest?.versionNumber || 0) + 1, userId, status: "draft", isCurrent: true }));
        await manager.createQueryBuilder().update(ArticleVersionEntity).set({ isCurrent: false }).where("article_id = :id AND id != :version", { id: article.id, version: version.id }).execute();
        await manager.update(ArticleEntity, article.id, { currentVersionId: version.id });
        article.currentVersionId = version.id; article.currentVersion = version;
    }

    private async deleteContent(manager: EntityManager, article: ArticleEntity): Promise<void> {
        await manager.update(ArticleEntity, article.id, { currentVersionId: null, publishedVersionId: null });
        await manager.delete(ArticleOperationLogEntity, { articleId: article.id });
        await manager.delete(ArticleVersionEntity, { articleId: article.id });
        await manager.delete(ArticleEntity, article.id);
    }

    private async getAllSubcategoryIds(categoryId: number): Promise<number[]> {
        const categoryIds = [categoryId];
        const subcategories = await this.categoryRepository.find({
            where: { parentId: categoryId },
        });

        for (const subcategory of subcategories) {
            const childIds = await this.getAllSubcategoryIds(subcategory.id);
            categoryIds.push(...childIds);
        }

        return categoryIds;
    }

    private async validateCoverImages(coverImages: string[], category: CategoryEntity): Promise<void> {
        if (!coverImages || coverImages.length === 0) {
            return;
        }

        const config = category?.config || {};
        const maxCoverImages = config.maxCoverImages || 5;

        if (coverImages.length > maxCoverImages) {
            throw new BadRequestException({
                code: ArticleHttpCode.COVER_IMAGES_EXCEED_LIMIT,
                message: `封面图片数量不能超过 ${maxCoverImages} 张`,
            });
        }
    }

    private async enforceVersionLimit(articleId: number, category: CategoryEntity, manager: any): Promise<void> {
        const config = category?.config || {};
        const maxVersions = config.maxVersions || 10;

        const versionCount = await manager.count(ArticleVersionEntity, {
            where: { articleId },
        });

        if (versionCount >= maxVersions) {
            const versionsToDelete = await manager.find(ArticleVersionEntity, {
                where: {
                    articleId,
                    status: "draft",
                    isCurrent: false,
                },
                order: { versionNumber: "ASC" },
                take: versionCount - maxVersions + 1,
            });

            if (versionsToDelete.length > 0) {
                const idsToDelete = versionsToDelete.map((v: ArticleVersionEntity) => v.id);
                await manager.delete(ArticleVersionEntity, idsToDelete);
            }
        }
    }

    /**
     * Validate scheduled publish time
     */
    private validateScheduledTime(scheduledAt: string | Date | null | undefined): void {
        if (!scheduledAt) {
            return;
        }

        const scheduledDate = typeof scheduledAt === "string" ? new Date(scheduledAt) : scheduledAt;

        // Check if date is valid
        if (isNaN(scheduledDate.getTime())) {
            throw new BadRequestException({
                code: ArticleHttpCode.INVALID_SCHEDULED_TIME,
                message: "预定发布时间格式无效",
            });
        }

        // Check if scheduled time is in the future
        const now = new Date();
        if (scheduledDate <= now) {
            throw new BadRequestException({
                code: ArticleHttpCode.SCHEDULED_TIME_IN_PAST,
                message: "预定发布时间必须晚于当前时间",
            });
        }
    }

    /**
     * Find all scheduled articles (articles with scheduledAt in the future and status is draft)
     */
    async findScheduled(): Promise<ArticleEntity[]> {
        if (this.contentReads?.enabled) return this.contentReads.scheduled(true);
        try {
            const now = new Date();

            const articles = await this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoinAndSelect("article.currentVersion", "currentVersion")
                .where("article.status = :status", { status: "draft" })
                .andWhere("article.scheduledAt IS NOT NULL")
                .andWhere("article.scheduledAt <= :now", { now })
                .orderBy("article.scheduledAt", "ASC")
                .getMany();

            return articles;
        } catch (error) {
            this.logger.error(`Failed to find scheduled articles: ${error.message}`, error.stack);
            throw new BadRequestException("查询预定发布文章失败");
        }
    }

    /**
     * Find all pending scheduled articles (for display purposes)
     */
    async findPendingScheduled(): Promise<ArticleEntity[]> {
        if (this.contentReads?.enabled) return this.contentReads.scheduled(false);
        try {
            const now = new Date();

            const articles = await this.articleRepository
                .createQueryBuilder("article")
                .leftJoinAndSelect("article.category", "category")
                .leftJoinAndSelect("article.currentVersion", "currentVersion")
                .where("article.status = :status", { status: "draft" })
                .andWhere("article.scheduledAt IS NOT NULL")
                .andWhere("article.scheduledAt > :now", { now })
                .orderBy("article.scheduledAt", "ASC")
                .getMany();

            return articles;
        } catch (error) {
            this.logger.error(`Failed to find pending scheduled articles: ${error.message}`, error.stack);
            throw new BadRequestException("查询待发布文章失败");
        }
    }

    /**
     * Update scheduled publish time with operation logging
     */
    async updateScheduledTime(id: number, input: ContentMutationDto & { scheduledAt: string | null }, userId: string): Promise<ContentWriteResult> {
        if (this.contentCommands?.enabled) return this.contentCommands.updateScheduledTime(id, input, userId);
        if (input?.scheduledAt === undefined) throw new BadRequestException("CONTENT_SCHEDULE_REQUIRED");
        return this.contentCommand("schedule", id, input, userId, async (manager, article) => {
            if (article.status !== "draft") throw new BadRequestException("ARTICLE_SCHEDULE_REQUIRES_DRAFT");
            this.validateScheduledTime(input.scheduledAt);
            const beforeData = { scheduledAt: article.scheduledAt };
            await manager.update(ArticleEntity, id, { scheduledAt: input.scheduledAt ? new Date(input.scheduledAt) : null });
            await manager.save(ArticleOperationLogEntity, manager.create(ArticleOperationLogEntity, {
                articleId: id, userId, operationType: input.scheduledAt ? "schedule_publish" : "cancel_schedule",
                description: input.scheduledAt ? `设置预定发布时间: ${input.scheduledAt}` : "取消预定发布",
                beforeData, afterData: { scheduledAt: input.scheduledAt }, status: "success",
            }));
            return this.writeResult(article);
        });
    }

}
