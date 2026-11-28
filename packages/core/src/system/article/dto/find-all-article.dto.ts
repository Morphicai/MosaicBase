import { ApiProperty } from "@nestjs/swagger";
import { IsOptional, IsNumber, IsEnum, IsString, MaxLength, Min } from "class-validator";
import { Type } from "class-transformer";

export class FindAllArticleDto {
    @ApiProperty({ description: "页码", required: false, default: 1 })
    @IsOptional()
    @Type(() => Number)
    @IsNumber({}, { message: "page 必须为数字类型" })
    @Min(1, { message: "page 最小值为 1" })
    readonly page?: number = 1;

    @ApiProperty({ description: "每页数量", required: false, default: 10 })
    @IsOptional()
    @Type(() => Number)
    @IsNumber({}, { message: "pageSize 必须为数字类型" })
    @Min(1, { message: "pageSize 最小值为 1" })
    readonly pageSize?: number = 10;

    @ApiProperty({ description: "分类ID（已废弃，请使用 categoryCode）", required: false, deprecated: true })
    @IsOptional()
    @Type(() => Number)
    @IsNumber({}, { message: "categoryId 必须为数字类型" })
    readonly categoryId?: number;

    @ApiProperty({ description: "分类标识符", required: false })
    @IsOptional()
    @IsString({ message: "categoryCode 必须为字符串类型" })
    readonly categoryCode?: string;

    @ApiProperty({ description: "公开列表的分类范围；exact 只查询所选分类", required: false, enum: ["exact", "tree"] })
    @IsOptional()
    @IsEnum(["exact", "tree"])
    readonly categoryScope?: "exact" | "tree";

    @ApiProperty({ description: "文章状态", required: false, enum: ["draft", "published", "archived"] })
    @IsOptional()
    @IsEnum(["draft", "published", "archived"], { message: "status 必须为 draft, published 或 archived" })
    readonly status?: string;

    @ApiProperty({ description: "排序字段", required: false, enum: ["publishedAt", "updateDate", "sortWeight"] })
    @IsOptional()
    @IsEnum(["publishedAt", "updateDate", "sortWeight"], {
        message: "sortBy 必须为 publishedAt, updateDate 或 sortWeight",
    })
    readonly sortBy?: string = "publishedAt";

    @ApiProperty({ description: "排序方向", required: false, enum: ["ASC", "DESC"] })
    @IsOptional()
    @IsEnum(["ASC", "DESC"], { message: "sortOrder 必须为 ASC 或 DESC" })
    readonly sortOrder?: "ASC" | "DESC" = "DESC";

    @ApiProperty({ description: "搜索关键词", required: false })
    @IsOptional()
    @IsString({ message: "keyword 必须为字符串类型" })
    readonly keyword?: string;

    @ApiProperty({ description: "内容语言；后台列表缺省时不按语言过滤，公开列表缺省时取站点默认语言", required: false })
    @IsOptional()
    @IsString({ message: "language 必须为字符串类型" })
    readonly language?: string;

    @ApiProperty({ description: "译文组标识：只返回同一译文组的各语言文章", required: false })
    @IsOptional()
    @IsString({ message: "translationGroup 必须为字符串类型" })
    @MaxLength(36, { message: "translationGroup 不能超过 36 个字符" })
    readonly translationGroup?: string;
}
