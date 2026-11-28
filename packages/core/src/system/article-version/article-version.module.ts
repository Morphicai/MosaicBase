import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { ArticleVersionService } from "./article-version.service";
import { ArticleVersionController } from "./article-version.controller";
import { ArticleVersionEntity } from "./entities/article-version.entity";
import { ArticleEntity } from "../article/entities/article.entity";
import { CategoryEntity } from "../category/entities/category.entity";
import { VersionDiffService } from "./services/version-diff.service";
import { ArticleModule } from "../article/article.module";
import { OssModule } from "../oss/oss.module";

@Module({
    imports: [
        TypeOrmModule.forFeature([ArticleVersionEntity, ArticleEntity, CategoryEntity]),
        OssModule,
        ArticleModule,
    ],
    controllers: [ArticleVersionController],
    providers: [ArticleVersionService, VersionDiffService],
    exports: [ArticleVersionService],
})
export class ArticleVersionModule {}
