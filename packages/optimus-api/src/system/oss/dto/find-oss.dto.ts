import { ApiProperty } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDateString, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from "class-validator";

import { ReqListQuery } from "../../../shared/utils/req-list-query";

export class FindOssDto extends ReqListQuery {
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(1_000_000)
    declare page: number;

    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    declare size: number;

    @ApiProperty({ description: "搜索条件，起始时间", required: false })
    @IsOptional()
    @IsDateString()
    startDay?: string;

    @ApiProperty({ description: "搜索条件，结束时间", required: false })
    @IsOptional()
    @IsDateString()
    endDay?: string;

    @ApiProperty({ description: "文件名关键字（匹配原始文件名与存储键名）", required: false })
    @IsOptional()
    @IsString()
    @MaxLength(100)
    keyword?: string;

    @ApiProperty({ description: "可见性筛选", enum: ["public", "private"], required: false })
    @IsOptional()
    @IsIn(["public", "private"])
    accessType?: string;

    @ApiProperty({ description: "每页条数（与 size 等价，size 优先）", required: false })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(100)
    pageSize?: number;
}
