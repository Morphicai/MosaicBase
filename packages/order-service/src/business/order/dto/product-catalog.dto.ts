import { IsEnum, IsNumber, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from "class-validator";
import { Type } from "class-transformer";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ProductStatus } from "../entities/product.entity";

export class ProductQueryDto {
    @ApiPropertyOptional({ description: "商品代码" })
    @IsOptional()
    @IsString()
    productCode?: string;

    @ApiPropertyOptional({ description: "商品名称" })
    @IsOptional()
    @IsString()
    productName?: string;

    @ApiPropertyOptional({ description: "商品类型" })
    @IsOptional()
    @IsString()
    productType?: string;

    @ApiPropertyOptional({ description: "商品状态", enum: ProductStatus })
    @IsOptional()
    @IsEnum(ProductStatus)
    status?: ProductStatus;

    @ApiPropertyOptional({ description: "页码", default: 1 })
    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(1)
    page?: number = 1;

    @ApiPropertyOptional({ description: "每页数量", default: 20 })
    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(1)
    @Max(100)
    pageSize?: number = 20;
}

export class CreateProductDto {
    @ApiProperty({ description: "稳定商品代码", example: "CHARACTER_ALL_SERVER" })
    @IsString()
    @MinLength(2)
    @MaxLength(100)
    @Matches(/^[A-Za-z][A-Za-z0-9_-]{1,99}$/, { message: "商品代码只能包含字母、数字、下划线和短横线" })
    productCode: string;

    @ApiProperty({ description: "商品名称" })
    @IsString()
    @MinLength(1)
    @MaxLength(200)
    productName: string;

    @ApiPropertyOptional({ description: "商品类型", default: "service" })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    productType?: string = "service";

    @ApiProperty({ description: "售价", minimum: 0 })
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    @Max(99999999.99)
    price: number;

    @ApiPropertyOptional({ description: "原价，默认等于售价" })
    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    @Max(99999999.99)
    originalPrice?: number;

    @ApiPropertyOptional({ description: "货币代码", default: "CNY" })
    @IsOptional()
    @IsString()
    @MaxLength(3)
    @Matches(/^[A-Za-z]{3}$/, { message: "货币必须是 3 位字母代码" })
    currency?: string = "CNY";

    @ApiProperty({ description: "履约 handler key", example: "create-guild" })
    @IsString()
    @MinLength(1)
    @MaxLength(100)
    @Matches(/^[a-z][a-z0-9-]{0,99}$/, { message: "履约 key 需为小写 slug" })
    fulfillmentKey: string;

    @ApiPropertyOptional({ description: "商品描述" })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    description?: string;

    @ApiPropertyOptional({ description: "受控 metadata" })
    @IsOptional()
    @IsObject()
    metadata?: Record<string, any>;

    @ApiPropertyOptional({ description: "创建后状态", enum: ProductStatus, default: ProductStatus.INACTIVE })
    @IsOptional()
    @IsEnum(ProductStatus)
    status?: ProductStatus = ProductStatus.INACTIVE;
}

export class UpdateProductDto {
    @ApiProperty({ description: "商品名称" })
    @IsString()
    @MinLength(1)
    @MaxLength(200)
    productName: string;

    @ApiPropertyOptional({ description: "商品类型" })
    @IsOptional()
    @IsString()
    @MaxLength(32)
    productType?: string;

    @ApiProperty({ description: "售价", minimum: 0 })
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    @Max(99999999.99)
    price: number;

    @ApiPropertyOptional({ description: "原价" })
    @IsOptional()
    @Type(() => Number)
    @IsNumber()
    @Min(0)
    @Max(99999999.99)
    originalPrice?: number;

    @ApiPropertyOptional({ description: "货币代码" })
    @IsOptional()
    @IsString()
    @MaxLength(3)
    @Matches(/^[A-Za-z]{3}$/, { message: "货币必须是 3 位字母代码" })
    currency?: string;

    @ApiProperty({ description: "履约 handler key" })
    @IsString()
    @MaxLength(100)
    @Matches(/^[a-z][a-z0-9-]{0,99}$/, { message: "履约 key 需为小写 slug" })
    fulfillmentKey: string;

    @ApiPropertyOptional({ description: "商品描述" })
    @IsOptional()
    @IsString()
    @MaxLength(500)
    description?: string;

    @ApiPropertyOptional({ description: "受控 metadata" })
    @IsOptional()
    @IsObject()
    metadata?: Record<string, any>;
}

export class UpdateProductStatusDto {
    @ApiProperty({ description: "商品状态", enum: ProductStatus })
    @IsEnum(ProductStatus)
    status: ProductStatus;
}

export interface ProductView {
    id: number;
    productCode: string;
    productName: string;
    productType: string;
    price: number;
    originalPrice: number;
    currency: string;
    status: ProductStatus;
    fulfillmentKey: string;
    version: number;
    metadata?: Record<string, any>;
    isBuiltIn: boolean;
    description?: string;
    createDate: Date;
    updateDate: Date;
}
