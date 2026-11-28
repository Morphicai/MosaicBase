import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ArticleService } from "./article.service";
import { ArticleController } from "./article.controller";
import { PublicArticleController } from "./public-article.controller";
import { ArticleEntity } from "./entities/article.entity";
import { ArticleVersionEntity } from "../article-version/entities/article-version.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { ArticleOperationLogEntity } from "./entities/article-operation-log.entity";
import { AuthModule } from "../auth/auth.module";
import { SiteModule } from "../site/site.module";
import { ArticleOperationLogService } from "./services/article-operation-log.service";
import { ArticleValidationService } from "./services/article-validation.service";
import { OssModule } from "../oss/oss.module";
import { ContentWriteReceipt } from "./entities/content-write-receipt.entity";
import { ServiceOpsModule } from "../service-ops/service-ops.module";
import { ContentEngineModule } from "../content-engine/content-engine.module";
import { PromotionModule } from "../promotion/promotion.module";
import { MetadataModule } from "../metadata/metadata.module";
import { CategoryModule } from "../category/category.module";
import { ArticleContentStore } from "./article-content.store";
import { ArticleContentReads } from "./article-content.reads";
import { ArticleContentCommands } from "./article-content.commands";

@Module({
    imports: [
        TypeOrmModule.forFeature([ArticleEntity, ArticleVersionEntity, CategoryEntity, ArticleOperationLogEntity, ContentWriteReceipt]),
        AuthModule,
        SiteModule, // 语言白名单来自站点配置声明的启用语言
        OssModule,
        ServiceOpsModule,
        ContentEngineModule,
        CategoryModule,
        PromotionModule,
        MetadataModule,
    ],
    controllers: [ArticleController, PublicArticleController],
    providers: [ArticleService, ArticleOperationLogService, ArticleValidationService, ArticleContentStore, ArticleContentReads, ArticleContentCommands],
    exports: [ArticleService, ArticleOperationLogService, ArticleValidationService, ArticleContentReads],
})
export class ArticleModule {}
