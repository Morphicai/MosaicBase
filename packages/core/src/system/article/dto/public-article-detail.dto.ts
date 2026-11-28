import { ApiProperty } from "@nestjs/swagger";
import { CategoryEntity } from "../../category/entities/category.entity";

/**
 * 某篇文章在另一种语言下**已发布**的译文。
 *
 * 只含语言与该语言下的 slug：译文的 slug 不要求与当前文章相同，C 端据此生成
 * hreflang 与语言切换链接。刻意不含译文组标识，也不含任何内容。
 */
export class PublicArticleTranslationDto {
    @ApiProperty({ description: "译文语言，如 en-US" })
    language: string;

    @ApiProperty({ description: "该语言下的 slug" })
    slug: string;
}

/**
 * 公开文章详情 DTO
 * 将版本数据扁平化，隐藏版本概念，让客户端感知不到版本的存在
 */
export class PublicArticleDetailDto {
    extensions?: Record<string, string | boolean | number>;

    @ApiProperty({ description: "文章ID" })
    id: number;

    @ApiProperty({ description: "URL友好的标识符" })
    slug: string;

    @ApiProperty({ description: "文章语言，如 zh-CN / en-US" })
    language: string;

    @ApiProperty({
        description: "该文章在其他语言下已发布的译文；没有则为空数组",
        type: [PublicArticleTranslationDto],
    })
    translations: PublicArticleTranslationDto[];

    @ApiProperty({ description: "当前发布状态" })
    status: string;

    @ApiProperty({ description: "实际发布时间" })
    publishedAt: Date;

    @ApiProperty({ description: "分类信息" })
    category: CategoryEntity;

    @ApiProperty({ description: "文章标题（来自当前版本）" })
    title: string;

    @ApiProperty({ description: "文章摘要（来自当前版本）" })
    summary: string;

    @ApiProperty({ description: "文章内容HTML（来自当前版本）" })
    content: string;

    promotion?: { title: string; body: string; actionLabel?: string; actionHref?: string; language: string } | null;

    @ApiProperty({ description: "封面图片数组（来自当前版本）" })
    coverImages: string[];

    @ApiProperty({ description: "排序权重（来自当前版本）" })
    sortWeight: number;

    @ApiProperty({ description: "SEO标题（来自当前版本）" })
    seoTitle: string;

    @ApiProperty({ description: "SEO描述（来自当前版本）" })
    seoDescription: string;

    @ApiProperty({ description: "SEO关键词（来自当前版本）" })
    seoKeywords: string;

    @ApiProperty({ description: "创建时间" })
    createDate: Date;

    @ApiProperty({ description: "更新时间" })
    updateDate: Date;
}
