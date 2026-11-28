import { Injectable, Logger, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ArticleOperationLogEntity } from "../entities/article-operation-log.entity";
import { databaseTransaction } from "../../../shared/database/transaction";
import { ContentEngine } from "../../content-engine/content-engine.service";
import { ARTICLE_OPERATIONS_COLLECTION } from "../article-content-model";
import { articleIdExists, nativeCollectionOptions } from "../article-content.store";

export interface CreateOperationLogDto {
    articleId: number;
    operationType: string;
    description?: string;
    beforeData?: Record<string, any>;
    afterData?: Record<string, any>;
    userId: string;
    status?: string;
    errorMessage?: string;
}

type NativeOperation = Omit<CreateOperationLogDto, "articleId" | "userId"> & { id: number; article: number; actor: string; createdAt: string };

function projectOperation(doc: NativeOperation): ArticleOperationLogEntity {
    const { id, article, actor, operationType, description, beforeData, afterData, status, errorMessage, createdAt } = doc;
    return Object.assign(new ArticleOperationLogEntity(), { id, articleId: article, userId: actor, operationType, description,
        beforeData, afterData, status, errorMessage, createDate: new Date(createdAt) });
}

@Injectable()
export class ArticleOperationLogService {
    private readonly logger = new Logger(ArticleOperationLogService.name);

    constructor(
        @InjectRepository(ArticleOperationLogEntity)
        private readonly operationLogRepository: Repository<ArticleOperationLogEntity>,
        @Optional() private readonly content?: ContentEngine,
    ) {}

    /**
     * Create an operation log entry
     */
    async createLog(data: CreateOperationLogDto): Promise<ArticleOperationLogEntity> {
        try {
            if (this.content?.supportsTransactions) {
                const { articleId, userId, ...log } = data;
                return projectOperation(await this.content.localApi().create<NativeOperation>({ ...nativeCollectionOptions,
                    collection: ARTICLE_OPERATIONS_COLLECTION, data: { ...log, article: articleId, actor: userId, status: log.status || "success" } }));
            }
            const log = this.operationLogRepository.create({
                articleId: data.articleId,
                operationType: data.operationType,
                description: data.description,
                beforeData: data.beforeData,
                afterData: data.afterData,
                userId: data.userId,
                status: data.status || "success",
                errorMessage: data.errorMessage,
            });

            return await databaseTransaction(this.operationLogRepository.manager, manager => manager.save(ArticleOperationLogEntity, log));
        } catch (error) {
            this.logger.error(`Failed to create operation log: ${error.message}`, error.stack);
            // Don't throw error to avoid breaking the main operation
            return null;
        }
    }

    /**
     * Get operation logs for an article
     */
    async getArticleLogs(articleId: number, limit = 50): Promise<ArticleOperationLogEntity[]> {
        if (this.content?.supportsTransactions) return this.contentLogs(articleId, undefined, limit);
        try {
            return await this.operationLogRepository.find({
                where: { articleId },
                order: { createDate: "DESC" },
                take: limit,
            });
        } catch (error) {
            this.logger.error(`Failed to get operation logs for article ${articleId}: ${error.message}`, error.stack);
            return [];
        }
    }

    /**
     * Get operation logs by type
     */
    async getLogsByType(articleId: number, operationType: string, limit = 50): Promise<ArticleOperationLogEntity[]> {
        if (this.content?.supportsTransactions) return this.contentLogs(articleId, operationType, limit);
        try {
            return await this.operationLogRepository.find({
                where: { articleId, operationType },
                order: { createDate: "DESC" },
                take: limit,
            });
        } catch (error) {
            this.logger.error(
                `Failed to get operation logs for article ${articleId} with type ${operationType}: ${error.message}`,
                error.stack,
            );
            return [];
        }
    }

    private async contentLogs(articleId: number, operationType: string, limit: number): Promise<ArticleOperationLogEntity[]> {
        if (!articleIdExists(articleId)) return [];
        const where = { article: { equals: articleId }, ...(operationType && { operationType: { equals: operationType } }) };
        const pageSize = Math.max(1, Math.min(200, Math.trunc(Number(limit)) || 50));
        const { docs } = await this.content.localApi().find<NativeOperation>({ ...nativeCollectionOptions,
            collection: ARTICLE_OPERATIONS_COLLECTION, where, limit: pageSize, sort: ["-createdAt", "-id"] });
        return docs.map(projectOperation);
    }
}
