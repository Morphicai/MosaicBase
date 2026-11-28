import { Injectable, NotFoundException, Optional } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ArticleVersionEntity } from "./entities/article-version.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { VersionDiffService, VersionComparison } from "./services/version-diff.service";
import { ArticleContentReads } from "../article/article-content.reads";

/** History is read-only. All mutations use ArticleService's revision/receipt protocol. */
@Injectable()
export class ArticleVersionService {
    constructor(
        @InjectRepository(ArticleVersionEntity) private readonly versions: Repository<ArticleVersionEntity>,
        @InjectRepository(ArticleEntity) private readonly articles: Repository<ArticleEntity>,
        private readonly diffs: VersionDiffService,
        @Optional() private readonly content?: ArticleContentReads,
    ) {}
    async findByArticle(articleId: number): Promise<ArticleVersionEntity[]> {
        if (this.content?.enabled) return this.content.findVersions(articleId);
        if (!await this.articles.findOne(articleId)) throw new NotFoundException("ARTICLE_NOT_FOUND");
        return this.versions.find({ where: { articleId }, order: { versionNumber: "DESC" } });
    }
    async findOne(articleId: number, versionId: number): Promise<ArticleVersionEntity> {
        if (this.content?.enabled) return this.content.findVersion(articleId, versionId);
        const version = await this.versions.findOne({ where: { articleId, id: versionId }, relations: ["article"] });
        if (!version) throw new NotFoundException("CONTENT_VERSION_NOT_FOUND");
        return version;
    }
    async compareVersions(articleId: number, one: number, two: number): Promise<VersionComparison> {
        const versions = await Promise.all([this.findOne(articleId, one), this.findOne(articleId, two)]);
        return this.diffs.compareVersions(...versions);
    }
    async canDeleteVersion(articleId: number, versionId: number): Promise<{ canDelete: boolean; reason?: string }> {
        const version = await this.findOne(articleId, versionId);
        const canDelete = ![Number(version.article.currentVersionId), Number(version.article.publishedVersionId)].includes(versionId);
        return { canDelete, ...(canDelete ? {} : { reason: "CONTENT_VERSION_REFERENCED" }) };
    }
    async getVersionStats(articleId: number) {
        const versions = await this.findByArticle(articleId);
        return { totalVersions: versions.length, draftVersions: versions.filter(v => v.status === "draft").length,
            publishedVersions: versions.filter(v => v.status === "published").length, archivedVersions: versions.filter(v => v.status === "archived").length,
            currentVersion: versions.find(v => v.isCurrent), latestVersion: versions[0], oldestVersion: versions[versions.length - 1] };
    }
}
