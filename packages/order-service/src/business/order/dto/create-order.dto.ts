import { IsString, IsNotEmpty, IsOptional, IsObject, IsNumber, IsEnum, Min } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { OrderStatus } from "../entities/order.entity";

/**
 * 创建订单请求 DTO
 */
export class CreateOrderWithAuthDto {
    @ApiProperty({ description: "产品ID", example: "PROD001" })
    @IsString()
    @IsNotEmpty()
    productId: string;

    @ApiPropertyOptional({ description: "展示金额（服务端不信任，可省略）", example: 100.0 })
    @IsOptional()
    @IsNumber()
    @Min(0)
    amount: number;

    @ApiPropertyOptional({ description: "支付供应商代码；未填写时使用唯一可用供应商", example: "mock" })
    @IsOptional()
    @IsString()
    provider?: string;

    @ApiPropertyOptional({ description: "游戏订单号" })
    @IsOptional()
    @IsString()
    cpOrderNo?: string;

    @ApiPropertyOptional({ description: "角色名" })
    @IsOptional()
    @IsString()
    roleName?: string;

    @ApiPropertyOptional({ description: "区服名" })
    @IsOptional()
    @IsString()
    serverName?: string;

    @ApiPropertyOptional({ description: "扩展参数（JSON对象）" })
    @IsOptional()
    @IsObject()
    extrasParams?: Record<string, any>;
}

/**
 * 创建订单响应 DTO
 */
export class CreateOrderResponseDto {
    @ApiProperty({ description: "订单ID" })
    orderId: string;

    @ApiProperty({ description: "订单号" })
    orderNo: string;

    @ApiProperty({ description: "用户ID" })
    uid: string;

    @ApiProperty({ description: "产品ID" })
    productId: string;

    @ApiProperty({ description: "订单金额" })
    amount: number;

    @ApiProperty({ description: "订单状态", enum: OrderStatus })
    status: OrderStatus;

    @ApiProperty({ description: "创建时间" })
    createdAt: string;

    @ApiPropertyOptional({ description: "支付供应商代码" })
    payType?: string;
}
