import { cleanArticleHtml, cleanCoverImages } from "./utils/content-safety";
import { containsPattern } from "./utils/like-pattern";
import { Injectable, Logger, NotFoundException, BadRequestException, ConflictException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository, Connection, Brackets } from "typeorm";
import { randomUUID } from "crypto";
import { ArticleEntity } from "./entities/article.entity";
import { CreateArticleDto } from "./dto/create-article.dto";
import { UpdateArticleDto } from "./dto/update-article.dto";
import { FindAllArticleDto } from "./dto/find-all-article.dto";
import { ArticleTranslationSummaryDto, PaginatedArticleDto } from "./dto/paginated-article.dto";
import { PublicArticleDetailDto, PublicArticleTranslationDto } from "./dto/public-article-detail.dto";
import { PaginatedArticleListDto } from "./dto/paginated-article-list.dto";
import { ArticleListItemDto } from "./dto/article-list-item.dto";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleHttpCode } from "./enums/article-http-code.enum";
import { generateSlug, validateSlugFormat, generateUniqueSlug } from "./utils/slug-generator";
import { ArticleOperationLogService } from "./services/article-operation-log.service";
import { SiteService } from "../site/site.service";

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
        private readonly connection: Connection,
        private readonly operationLogService: ArticleOperationLogService,
        private readonly siteService: SiteService,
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
        const language = requested?.trim() || site.defaultLanguage;
        if (!site.enabledLanguages.includes(language)) {
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_LANGUAGE_NOT_ENABLED,
                message: `语言 ${language} 未在站点启用语言中声明`,
            });
        }
        return language;
    }

    /**
     * Create a new article with its first version
     */
    async create(createArticleDto: CreateArticleDto, userId: string): Promise<ArticleEntity> {
        const language = await this.resolveLanguage(createArticleDto.language);
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            // Verify category exists
            const category = await queryRunner.manager.findOne(CategoryEntity, {
                where: { id: createArticleDto.categoryId },
            });

            if (!category) {
                throw new NotFoundException({
                    code: ArticleHttpCode.CATEGORY_NOT_FOUND,
                    message: `分类 ID ${createArticleDto.categoryId} 不存在`,
                });
            }

            // Validate cover images against category config
            await this.validateCoverImages(createArticleDto.coverImages, category);

            // Validate scheduled time if provided
            this.validateScheduledTime(createArticleDto.scheduledAt);

            // 译文组：显式传入即加入既有组（新增译文），未传则自成一组。
            // 组内同一语言只允许一篇译文——这是「一篇文章的某种语言只有一份」
            // 的落地点，也是 DB 上 `uk_article_translation_language` 的业务前置检查
            // （先查再写，给出可读错误，而不是把约束冲突抛给调用方）。
            const translationGroup = createArticleDto.translationGroup?.trim() || randomUUID();
            if (createArticleDto.translationGroup?.trim()) {
                const duplicate = await queryRunner.manager.findOne(ArticleEntity, {
                    where: { translationGroup, language },
                });
                if (duplicate) {
                    throw new BadRequestException({
                        code: ArticleHttpCode.ARTICLE_TRANSLATION_LANGUAGE_EXISTS,
                        message: `该译文组已存在 ${language} 译文，请改用编辑而非新增`,
                    });
                }
            }

            // Validate slug format and uniqueness if provided
            const slug = createArticleDto.slug?.trim();
            if (slug && slug.length > 0) {
                if (!validateSlugFormat(slug)) {
                    throw new BadRequestException({
                        code: ArticleHttpCode.INVALID_SLUG_FORMAT,
                        message: "slug 格式无效，只能包含小写字母、数字和连字符",
                    });
                }

                // slug 唯一性只在同一语言内成立：两种语言可以互为对应地使用同一个
                // slug（design.md D2）。
                const existingArticle = await queryRunner.manager.findOne(ArticleEntity, {
                    where: { slug, language },
                });
                if (existingArticle) {
                    throw new ConflictException({
                        code: ArticleHttpCode.ARTICLE_SLUG_ALREADY_EXISTS,
                        message: "该 slug 在当前语言下已被使用，请使用其他标识",
                    });
                }
            }

            // Create article
            const article = queryRunner.manager.create(ArticleEntity, {
                slug: slug && slug.length > 0 ? slug : null,
                language,
                translationGroup,
                categoryId: createArticleDto.categoryId,
                userId,
                status: "draft",
                scheduledAt: createArticleDto.scheduledAt ? new Date(createArticleDto.scheduledAt) : null,
            });

            const savedArticle = await queryRunner.manager.save(article);

            // Create first version
            const version = queryRunner.manager.create(ArticleVersionEntity, {
                articleId: savedArticle.id,
                versionNumber: 1,
                title: createArticleDto.title,
                summary: createArticleDto.summary?.trim() || null,
                content: cleanArticleHtml(createArticleDto.content),
                publicationMeta: { slug: slug || null, categoryId: category.id },
                coverImages: cleanCoverImages(createArticleDto.coverImages || []),
                sortWeight: createArticleDto.sortWeight || 0,
                seoTitle: createArticleDto.seoTitle?.trim() || null,
                seoDescription: createArticleDto.seoDescription?.trim() || null,
                seoKeywords: createArticleDto.seoKeywords?.trim() || null,
                status: "draft",
                isCurrent: true,
                userId,
            });

            const savedVersion = await queryRunner.manager.save(version);

            // Update article with current version reference
            await queryRunner.manager.update(ArticleEntity, savedArticle.id, {
                currentVersionId: savedVersion.id,
            });

            await queryRunner.commitTransaction();

            this.logger.log(`Created article: ${savedArticle.slug || "no-slug"} (ID: ${savedArticle.id})`);

            // Return article with relations
            return await this.findOne(savedArticle.id);
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (
                error instanceof NotFoundException ||
                error instanceof BadRequestException ||
                error instanceof ConflictException
            ) {
                throw error;
            }
            this.logger.error(`Failed to create article: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_CREATE_FAILED,
                message: "创建文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Find all articles with pagination, filtering, and sorting
     */
    async findAll(query: FindAllArticleDto): Promise<PaginatedArticleDto> {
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

            // Filter by category (including subcategories)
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

                const categoryIds = await this.getAllSubcategoryIds(category.id);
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
     * 授权预览：按稳定ID读当前编辑版本（草稿）。token 已由 controller 的 verifyPreviewToken 校验。
     * 与 findBySlugForPublic 的区别：用 currentVersion（当前编辑版本），不要求已发布，且 translations 按已发布译文返回。
     * 匿名访问/未带 token 都被 controller 拦住，这里只做数据查询。
     */
    async findOneForPublicPreview(id: number, requestedLanguage?: string): Promise<PublicArticleDetailDto> {
        const language = await this.resolveLanguage(requestedLanguage);
        const article = await this.articleRepository.findOne({
            where: { id, language },
            relations: ["category", "currentVersion"],
        });

        if (!article || article.isDeleted) {
            throw new NotFoundException({ code: ArticleHttpCode.ARTICLE_NOT_FOUND, message: `文章 ID ${id} 不存在` });
        }
        if (!article.currentVersion) {
            throw new NotFoundException({ code: ArticleHttpCode.ARTICLE_NOT_FOUND, message: "文章版本不存在" });
        }

        const meta = article.currentVersion.publicationMeta;
        const category = await this.categoryRepository.findOne({ where: { id: meta.categoryId } });
        const dto: PublicArticleDetailDto = {
            id: article.id,
            slug: meta.slug ?? article.slug,
            language: article.language,
            translations: await this.findPublishedTranslations(article),
            status: article.currentVersion.status,
            publishedAt: article.publishedAt,
            category,
            title: article.currentVersion.title,
            summary: article.currentVersion.summary,
            content: article.currentVersion.content,
            coverImages: article.currentVersion.coverImages || [],
            sortWeight: article.currentVersion.sortWeight,
            seoTitle: article.currentVersion.seoTitle || "",
            seoDescription: article.currentVersion.seoDescription || "",
            seoKeywords: article.currentVersion.seoKeywords || "",
            createDate: article.createDate,
            updateDate: article.updateDate,
        };
        return dto;
    }

    /**
     * Update article by creating a new version
     */
    async update(id: number, updateArticleDto: UpdateArticleDto, userId: string): Promise<ArticleEntity> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.findOne(id);

            if (article.isDeleted) throw new NotFoundException("文章已删除");
            const categoryId = updateArticleDto.categoryId ?? article.currentVersion.publicationMeta.categoryId;
            const category = await queryRunner.manager.findOne(CategoryEntity, { where: { id: categoryId } });
            if (!category) throw new NotFoundException("分类不存在");
            await this.validateCoverImages(updateArticleDto.coverImages, category);
            const nextSlug = updateArticleDto.slug !== undefined ? updateArticleDto.slug?.trim() || null : article.currentVersion.publicationMeta.slug;
            if (nextSlug && !validateSlugFormat(nextSlug)) throw new BadRequestException("slug 格式无效，只能包含小写字母、数字和连字符");
            if (nextSlug) {
                // slug 唯一性只在语言内成立——两种语言互为对应地使用同一个 slug
                // 是正常情形（design.md D2），全局比较会让「给英文译文也用中文
                // 那个 slug」这种正当操作被误判成冲突。
                const existing = await queryRunner.manager.findOne(ArticleEntity, {
                    where: { slug: nextSlug, language: article.language },
                });
                if (existing && Number(existing.id) !== Number(id)) throw new ConflictException("该 slug 在当前语言下已被使用");
            }

            // Update scheduled time if provided
            if (updateArticleDto.scheduledAt !== undefined) {
                // Validate scheduled time if it's being set (not cleared)
                if (updateArticleDto.scheduledAt) {
                    this.validateScheduledTime(updateArticleDto.scheduledAt);
                }

                await queryRunner.manager.update(ArticleEntity, id, {
                    scheduledAt: updateArticleDto.scheduledAt ? new Date(updateArticleDto.scheduledAt) : null,
                });
            }

            // Create new version with updated content
            const latestVersion = await queryRunner.manager.findOne(ArticleVersionEntity, {
                where: { articleId: id },
                order: { versionNumber: "DESC" },
            });

            const nextVersionNumber = latestVersion ? latestVersion.versionNumber + 1 : 1;

            // Check version limit and cleanup if necessary
            await this.enforceVersionLimit(id, category, queryRunner.manager);

            const newVersion = queryRunner.manager.create(ArticleVersionEntity, {
                articleId: id,
                versionNumber: nextVersionNumber,
                title: updateArticleDto.title || article.currentVersion.title,
                summary:
                    updateArticleDto.summary !== undefined
                        ? updateArticleDto.summary?.trim() || null
                        : article.currentVersion.summary,
                content: cleanArticleHtml(updateArticleDto.content ?? article.currentVersion.content),
                publicationMeta: { slug: nextSlug, categoryId },
                coverImages: cleanCoverImages(updateArticleDto.coverImages ?? article.currentVersion.coverImages ?? []),
                sortWeight: updateArticleDto.sortWeight ?? article.currentVersion.sortWeight,
                seoTitle:
                    updateArticleDto.seoTitle !== undefined
                        ? updateArticleDto.seoTitle?.trim() || null
                        : article.currentVersion.seoTitle,
                seoDescription:
                    updateArticleDto.seoDescription !== undefined
                        ? updateArticleDto.seoDescription?.trim() || null
                        : article.currentVersion.seoDescription,
                seoKeywords:
                    updateArticleDto.seoKeywords !== undefined
                        ? updateArticleDto.seoKeywords?.trim() || null
                        : article.currentVersion.seoKeywords,
                status: "draft",
                isCurrent: true,
                userId,
            });

            const savedVersion = await queryRunner.manager.save(newVersion);

            // Update current version flags
            await queryRunner.manager.update(ArticleVersionEntity, { articleId: id }, { isCurrent: false });
            await queryRunner.manager.update(ArticleVersionEntity, { id: savedVersion.id }, { isCurrent: true });

            // Update article's current version reference
            await queryRunner.manager.update(ArticleEntity, id, {
                currentVersionId: savedVersion.id,
            });

            await queryRunner.commitTransaction();

            const updatedArticle = await queryRunner.manager.findOne(ArticleEntity, { where: { id } });
            this.logger.log(
                `Updated article: ${
                    updatedArticle?.slug || "no-slug"
                } (ID: ${id}), created version ${nextVersionNumber}`,
            );

            return await this.findOne(id);
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (
                error instanceof NotFoundException ||
                error instanceof BadRequestException ||
                error instanceof ConflictException
            ) {
                throw error;
            }
            this.logger.error(`Failed to update article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                message: "更新文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Publish an article
     */
    async publish(id: number): Promise<ArticleEntity> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.findOne(id);

            if (article.isDeleted || !article.currentVersion) throw new BadRequestException("没有可发布的版本");
            const meta = article.currentVersion.publicationMeta;
            if (!meta.slug) throw new BadRequestException("发布前请填写 URL 标识");
            // slug 的唯一性作用域是语言，发布时也必须按语言比较：两种语言互为
            // 对应地使用同一个 slug 是正常情形（design.md D2），全局比较会把
            // 第二种语言的发布误判成冲突。
            const existing = await queryRunner.manager.findOne(ArticleEntity, {
                where: { slug: meta.slug, language: article.language },
            });
            if (existing && Number(existing.id) !== Number(id)) throw new ConflictException("该 slug 已被使用");
            if (!await queryRunner.manager.findOne(CategoryEntity, { where: { id: meta.categoryId } })) throw new NotFoundException("分类不存在");
            // 如果文章已经是发布状态，更新 publishedVersionId 为当前版本
            const isAlreadyPublished = article.status === "published";

            // Update article status and published time
            await queryRunner.manager.update(ArticleEntity, id, {
                status: "published",
                publishedAt: isAlreadyPublished ? article.publishedAt : new Date(),
                publishedVersionId: article.currentVersionId,
                slug: meta.slug,
                categoryId: meta.categoryId,
            });

            // Update current version status to published
            await queryRunner.manager.update(
                ArticleVersionEntity,
                { id: article.currentVersionId },
                { status: "published" },
            );

            await queryRunner.commitTransaction();

            this.logger.log(`Published article: ${article.slug} (ID: ${id})`);

            return await this.findOne(id);
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (error instanceof NotFoundException || error instanceof BadRequestException || error instanceof ConflictException) {
                throw error;
            }
            this.logger.error(`Failed to publish article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                message: "发布文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Archive an article
     */
    async archive(id: number): Promise<ArticleEntity> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.findOne(id);

            if (article.status === "archived") {
                throw new BadRequestException({
                    code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                    message: "文章已经是归档状态",
                });
            }

            // Update article status
            await queryRunner.manager.update(ArticleEntity, id, {
                status: "archived",
            });

            await queryRunner.commitTransaction();

            this.logger.log(`Archived article: ${article.slug} (ID: ${id})`);

            return await this.findOne(id);
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to archive article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                message: "归档文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Get article statistics
     */
    async getStats(): Promise<any> {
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
    async remove(id: number, userId: string): Promise<void> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.findOne(id);

            // 判断是否为已发布的文章
            const isPublished = article.status === "published" || article.publishedAt !== null;

            if (isPublished) {
                // 软删除：已发布的文章
                await queryRunner.manager.update(ArticleEntity, id, {
                    isDeleted: true,
                    deletedAt: new Date(),
                    deletedBy: userId,
                });

                await queryRunner.commitTransaction();
                this.logger.log(`Soft deleted article: ${article.slug} (ID: ${id})`);
            } else {
                // 硬删除：草稿文章
                // Step 1: Clear foreign key references in article table
                await queryRunner.manager.update(ArticleEntity, id, {
                    currentVersionId: null,
                    publishedVersionId: null,
                });

                // Step 2: Delete all versions
                await queryRunner.manager.delete(ArticleVersionEntity, { articleId: id });

                // Step 3: Delete article
                await queryRunner.manager.delete(ArticleEntity, id);

                await queryRunner.commitTransaction();
                this.logger.log(`Hard deleted article: ${article.slug} (ID: ${id})`);
            }
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (error instanceof NotFoundException) {
                throw error;
            }
            this.logger.error(`Failed to delete article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_DELETE_FAILED,
                message: "删除文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Find all deleted articles
     */
    async findDeleted(query: FindAllArticleDto): Promise<PaginatedArticleDto> {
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
    async restore(id: number): Promise<ArticleEntity> {
        try {
            const article = await this.articleRepository.findOne({
                where: { id },
                relations: ["category", "currentVersion", "publishedVersion"],
            });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 ID ${id} 不存在`,
                });
            }

            if (!article.isDeleted) {
                throw new BadRequestException({
                    code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                    message: "文章未被删除，无需恢复",
                });
            }

            await this.articleRepository.update(id, {
                isDeleted: false,
                deletedAt: null,
                deletedBy: null,
            });

            this.logger.log(`Restored article: ${article.slug} (ID: ${id})`);

            return await this.findOne(id);
        } catch (error) {
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to restore article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                message: "恢复文章失败",
            });
        }
    }

    /**
     * Check if an article can be permanently deleted
     */
    async canPermanentlyDelete(id: number): Promise<{ canDelete: boolean; reason?: string }> {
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
    async permanentlyDelete(id: number): Promise<void> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.articleRepository.findOne({ where: { id } });

            if (!article) {
                throw new NotFoundException({
                    code: ArticleHttpCode.ARTICLE_NOT_FOUND,
                    message: `文章 ID ${id} 不存在`,
                });
            }

            if (!article.isDeleted) {
                throw new BadRequestException({
                    code: ArticleHttpCode.ARTICLE_DELETE_FAILED,
                    message: "只能永久删除已标记为删除的文章",
                });
            }

            // 检查文章是否发布过
            const hasBeenPublished = article.publishedAt !== null || article.publishedVersionId !== null;
            if (hasBeenPublished) {
                throw new BadRequestException({
                    code: ArticleHttpCode.ARTICLE_DELETE_FAILED,
                    message: "已发布过的文章不支持永久删除，需要保留操作记录",
                });
            }

            // Step 1: Clear foreign key references
            await queryRunner.manager.update(ArticleEntity, id, {
                currentVersionId: null,
                publishedVersionId: null,
            });

            // Step 2: Delete all versions
            await queryRunner.manager.delete(ArticleVersionEntity, { articleId: id });

            // Step 3: Delete article
            await queryRunner.manager.delete(ArticleEntity, id);

            await queryRunner.commitTransaction();

            this.logger.log(`Permanently deleted article: ${article.slug} (ID: ${id})`);
        } catch (error) {
            await queryRunner.rollbackTransaction();
            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to permanently delete article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_DELETE_FAILED,
                message: "永久删除文章失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    // Helper methods

    private async getExistingSlugs(manager: any): Promise<string[]> {
        const articles = await manager.find(ArticleEntity, {
            select: ["slug"],
        });
        return articles.map((a: ArticleEntity) => a.slug);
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
    async updateScheduledTime(id: number, scheduledAt: string | null, userId: string): Promise<ArticleEntity> {
        const queryRunner = this.connection.createQueryRunner();
        await queryRunner.connect();
        await queryRunner.startTransaction();

        try {
            const article = await this.findOne(id);

            // Only draft articles can have scheduled publishing
            if (article.status !== "draft") {
                throw new BadRequestException({
                    code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                    message: "只有草稿状态的文章可以设置预定发布",
                });
            }

            const beforeData = {
                scheduledAt: article.scheduledAt,
                status: "draft",
            };

            // Validate scheduled time if it's being set (not cleared)
            if (scheduledAt) {
                this.validateScheduledTime(scheduledAt);
            }

            const newScheduledAt = scheduledAt ? new Date(scheduledAt) : null;

            // Update article scheduled time
            await queryRunner.manager.update(ArticleEntity, id, {
                scheduledAt: newScheduledAt,
            });

            const afterData = {
                scheduledAt: newScheduledAt,
                status: "draft",
            };

            // Log the operation
            const operationType = scheduledAt ? "schedule_publish" : "cancel_schedule";
            const description = scheduledAt ? `设置预定发布时间: ${scheduledAt}` : "取消预定发布";

            await this.operationLogService.createLog({
                articleId: id,
                operationType,
                description,
                beforeData,
                afterData,
                userId,
                status: "success",
            });

            await queryRunner.commitTransaction();

            this.logger.log(`Updated scheduled time for article ${id}: ${scheduledAt || "cancelled"}`);

            return await this.findOne(id);
        } catch (error) {
            await queryRunner.rollbackTransaction();

            // Log the failed operation
            await this.operationLogService.createLog({
                articleId: id,
                operationType: scheduledAt ? "schedule_publish" : "cancel_schedule",
                description: scheduledAt ? `设置预定发布时间: ${scheduledAt}` : "取消预定发布",
                userId,
                status: "failed",
                errorMessage: error.message,
            });

            if (error instanceof NotFoundException || error instanceof BadRequestException) {
                throw error;
            }
            this.logger.error(`Failed to update scheduled time for article ${id}: ${error.message}`, error.stack);
            throw new BadRequestException({
                code: ArticleHttpCode.ARTICLE_UPDATE_FAILED,
                message: "更新预定发布时间失败",
            });
        } finally {
            await queryRunner.release();
        }
    }

    /**
     * Cancel scheduled publishing
     */
    async cancelScheduledPublish(id: number, userId: string): Promise<ArticleEntity> {
        return this.updateScheduledTime(id, null, userId);
    }
}
