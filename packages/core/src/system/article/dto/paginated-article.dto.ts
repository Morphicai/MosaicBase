import { ApiProperty } from "@nestjs/swagger";
import { ArticleEntity } from "../entities/article.entity";

export class PaginatedArticleDto {
    @ApiProperty({ description: "文章列表；每项带同译文组各语言的状态摘要 translations" })
    items: Array<ArticleEntity & { translations?: ArticleTranslationSummaryDto[] }>;

    @ApiProperty({ description: "总数" })
    total: number;

    @ApiProperty({ description: "当前页码" })
    page: number;

    @ApiProperty({ description: "每页数量" })
    pageSize: number;

    @ApiProperty({ description: "总页数" })
    totalPages: number;
}

/** 后台列表里「同一译文组各语言」的状态摘要（含自己），用于一眼看出缺哪种语言。 */
export class ArticleTranslationSummaryDto {
    @ApiProperty({ description: "该语言文章 ID" })
    id: number;

    @ApiProperty({ description: "语言代码" })
    language: string;

    @ApiProperty({ description: "状态：draft / published / archived" })
    status: string;
}
