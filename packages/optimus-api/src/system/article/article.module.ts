import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ArticleService } from "./article.service";
import { ArticleController } from "./article.controller";
import { PublicArticleController } from "./public-article.controller";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleOperationLogEntity } from "./entities/article-operation-log.entity";
import { UserModule } from "../user/user.module";
import { SiteModule } from "../site/site.module";
import { ArticleOperationLogService } from "./services/article-operation-log.service";
import { ArticleValidationService } from "./services/article-validation.service";
import { OssModule } from "../oss/oss.module";
import { ContentWriteReceipt } from "./entities/content-write-receipt.entity";

@Module({
    imports: [
        TypeOrmModule.forFeature([ArticleEntity, ArticleVersionEntity, CategoryEntity, ArticleOperationLogEntity, ContentWriteReceipt]),
        UserModule, // Import UserModule to resolve JwtAuthGuard dependencies
        SiteModule, // 语言白名单来自站点配置声明的启用语言
        OssModule,
    ],
    controllers: [ArticleController, PublicArticleController],
    providers: [ArticleService, ArticleOperationLogService, ArticleValidationService],
    exports: [ArticleService, ArticleOperationLogService, ArticleValidationService],
})
export class ArticleModule {}
