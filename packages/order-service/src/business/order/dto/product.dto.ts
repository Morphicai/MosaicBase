import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

/**
 * 产品信息 DTO
 */
export class ProductDto {
    @ApiProperty({ description: "商品代码", example: "CHARACTER_ALL_SERVER" })
    id: string;

    @ApiProperty({ description: "商品名称", example: "全服角色" })
    name: string;

    @ApiProperty({ description: "产品价格（元）", example: 1.0 })
    price: number;

    @ApiPropertyOptional({ description: "货币代码", example: "CNY" })
    currency?: string;

    @ApiPropertyOptional({ description: "商品描述", example: "付费创建全服角色" })
    description?: string;
}

/**
 * 产品列表响应 DTO
 */
export class ProductListResponseDto {
    @ApiProperty({ description: "产品列表", type: [ProductDto] })
    products: ProductDto[];

    @ApiProperty({ description: "产品总数" })
    total: number;
}
