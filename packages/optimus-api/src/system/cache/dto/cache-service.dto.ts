import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsArray, IsInt, IsNotEmpty, IsOptional, IsPositive, IsString, ValidateNested, MaxLength } from "class-validator";
import { Type } from "class-transformer";

/**
 * `namespace`/`key` 是调用方在自己缓存空间内的定位——不是最终存储键。
 * 最终存储键会由服务端再套一层：`buildCacheKey(callerServiceKey, namespace)`，
 * 前缀取自 service token 校验出的调用方身份，不是这里传的字段（见
 * `CacheServiceController.scopedNamespace`）。
 */
export class CacheKeyDto {
    @ApiProperty({ description: "调用方自定义命名空间（会再套一层服务身份前缀）" })
    @IsString()
    @IsNotEmpty()
    @MaxLength(200)
    namespace: string;

    @ApiProperty({ description: "业务键" })
    @IsString()
    @IsNotEmpty()
    @MaxLength(500)
    key: string;
}

export class CacheSetDto extends CacheKeyDto {
    @ApiProperty({ description: "可 JSON 序列化的任意值" })
    value: unknown;

    @ApiPropertyOptional({ description: "存活秒数，不传则使用平台默认 TTL" })
    @IsOptional()
    @IsInt()
    @IsPositive()
    ttlSeconds?: number;
}

export class CacheSetManyDto {
    @ApiProperty({ description: "批量写入的条目", type: [CacheSetDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CacheSetDto)
    entries: CacheSetDto[];
}
