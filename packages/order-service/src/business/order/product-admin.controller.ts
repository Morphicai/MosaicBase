import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Put, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { PermResource } from "../../shared/decorators/auth.decorators";
import { ProductCatalogService } from "./services/product-catalog.service";
import { CreateProductDto, ProductQueryDto, UpdateProductDto, UpdateProductStatusDto } from "./dto/product-catalog.dto";
import { ResultData } from "../../shared/utils/result";

@ApiTags("商品管理（后台）")
@ApiBearerAuth()
@Controller("admin/products")
@PermResource("order-service:product")
export class ProductAdminController {
    constructor(private readonly productCatalogService: ProductCatalogService) {}

    @Get()
    @ApiOperation({ summary: "查询商品目录" })
    async list(@Query() query: ProductQueryDto): Promise<ResultData> {
        return this.productCatalogService.list(query);
    }

    @Post()
    @ApiOperation({ summary: "创建商品" })
    async create(@Body() dto: CreateProductDto): Promise<ResultData> {
        return this.productCatalogService.create(dto);
    }

    @Put(":id")
    @ApiOperation({ summary: "编辑商品" })
    async update(@Param("id", ParseIntPipe) id: number, @Body() dto: UpdateProductDto): Promise<ResultData> {
        return this.productCatalogService.update(id, dto);
    }

    @Patch(":id/status")
    @ApiOperation({ summary: "上下架商品" })
    async updateStatus(
        @Param("id", ParseIntPipe) id: number,
        @Body() dto: UpdateProductStatusDto,
    ): Promise<ResultData> {
        return this.productCatalogService.updateStatus(id, dto);
    }
}
