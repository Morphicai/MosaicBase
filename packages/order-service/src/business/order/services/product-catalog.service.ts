import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { Repository } from "typeorm";
import { ProductEntity, ProductStatus } from "../entities/product.entity";
import { ProductFulfillmentRegistry } from "./product-handler.service";
import {
    CreateProductDto,
    ProductQueryDto,
    ProductView,
    UpdateProductDto,
    UpdateProductStatusDto,
} from "../dto/product-catalog.dto";
import { ResultData } from "../../../shared/utils/result";

@Injectable()
export class ProductCatalogService {
    constructor(
        @InjectRepository(ProductEntity)
        private readonly productRepository: Repository<ProductEntity>,
        private readonly fulfillmentRegistry: ProductFulfillmentRegistry,
    ) {}

    async findActiveByCode(productCode: string): Promise<ProductEntity | null> {
        return this.productRepository.findOne({ where: { productCode, status: ProductStatus.ACTIVE } });
    }

    async listActive(): Promise<ProductEntity[]> {
        return this.productRepository.find({ where: { status: ProductStatus.ACTIVE }, order: { id: "ASC" } });
    }

    async list(query: ProductQueryDto): Promise<ResultData> {
        const page = query.page || 1;
        const pageSize = query.pageSize || 20;
        const builder = this.productRepository.createQueryBuilder("product");
        if (query.productCode) builder.andWhere("product.product_code LIKE :productCode", { productCode: `%${query.productCode}%` });
        if (query.productName) builder.andWhere("product.product_name LIKE :productName", { productName: `%${query.productName}%` });
        if (query.productType) builder.andWhere("product.product_type = :productType", { productType: query.productType });
        if (query.status) builder.andWhere("product.status = :status", { status: query.status });
        builder.orderBy("product.id", "ASC").skip((page - 1) * pageSize).take(pageSize);
        const [items, total] = await builder.getManyAndCount();
        return ResultData.ok({ items: items.map((item) => this.toView(item)), total, page, pageSize });
    }

    async create(dto: CreateProductDto): Promise<ResultData> {
        const productCode = dto.productCode.trim();
        if (!/^[A-Za-z][A-Za-z0-9_-]{1,99}$/.test(productCode)) {
            throw new BadRequestException("商品代码只能包含字母、数字、下划线和短横线");
        }
        if (await this.productRepository.findOne({ where: { productCode } })) {
            throw new ConflictException(`商品代码已存在: ${productCode}`);
        }
        this.assertPrice(dto.price, dto.originalPrice);
        const entity = this.productRepository.create({
            productCode,
            productName: dto.productName,
            productType: dto.productType || "service",
            price: dto.price,
            originalPrice: dto.originalPrice === undefined ? dto.price : dto.originalPrice,
            currency: (dto.currency || "CNY").toUpperCase(),
            status: dto.status || ProductStatus.INACTIVE,
            fulfillmentKey: dto.fulfillmentKey,
            version: 1,
            metadata: dto.metadata,
            isBuiltIn: false,
            description: dto.description,
        });
        if (entity.status === ProductStatus.ACTIVE) this.assertCanPublish(entity.fulfillmentKey);
        return ResultData.ok(this.toView(await this.productRepository.save(entity)));
    }

    async update(id: number, dto: UpdateProductDto): Promise<ResultData> {
        const product = await this.productRepository.findOne({ where: { id } });
        if (!product) throw new NotFoundException(`商品不存在: ${id}`);
        this.assertPrice(dto.price, dto.originalPrice);
        if (product.status === ProductStatus.ACTIVE) this.assertCanPublish(dto.fulfillmentKey);
        product.productName = dto.productName;
        product.productType = dto.productType || product.productType;
        product.price = dto.price;
        product.originalPrice = dto.originalPrice === undefined ? dto.price : dto.originalPrice;
        product.currency = (dto.currency || product.currency).toUpperCase();
        product.fulfillmentKey = dto.fulfillmentKey;
        product.description = dto.description;
        if (dto.metadata !== undefined) product.metadata = dto.metadata;
        product.version += 1;
        return ResultData.ok(this.toView(await this.productRepository.save(product)));
    }

    async updateStatus(id: number, dto: UpdateProductStatusDto): Promise<ResultData> {
        const product = await this.productRepository.findOne({ where: { id } });
        if (!product) throw new NotFoundException(`商品不存在: ${id}`);
        if (dto.status === ProductStatus.ACTIVE) this.assertCanPublish(product.fulfillmentKey);
        product.status = dto.status;
        product.version += 1;
        return ResultData.ok(this.toView(await this.productRepository.save(product)));
    }

    toView(product: ProductEntity): ProductView {
        return {
            id: product.id,
            productCode: product.productCode,
            productName: product.productName,
            productType: product.productType,
            price: Number(product.price),
            originalPrice: Number(product.originalPrice),
            currency: product.currency,
            status: product.status,
            fulfillmentKey: product.fulfillmentKey,
            version: product.version,
            metadata: product.metadata,
            isBuiltIn: Boolean(product.isBuiltIn),
            description: product.description,
            createDate: product.createDate,
            updateDate: product.updateDate,
        };
    }

    private assertCanPublish(fulfillmentKey: string): void {
        if (!this.fulfillmentRegistry.hasHandler(fulfillmentKey)) {
            throw new BadRequestException(`商品没有可用履约 handler，不能上架: ${fulfillmentKey}`);
        }
    }

    private assertPrice(price: number, originalPrice?: number): void {
        const salePrice = Number(price);
        const listPrice = originalPrice === undefined ? salePrice : Number(originalPrice);
        const isMoney = (value: number) =>
            Number.isFinite(value) && value >= 0 && Math.abs(Math.round(value * 100) - value * 100) < 1e-8;
        if (!isMoney(salePrice)) throw new BadRequestException("商品价格必须是两位小数以内的非负金额");
        if (!isMoney(listPrice)) throw new BadRequestException("原价必须是两位小数以内的非负金额");
        if (listPrice < salePrice) {
            throw new BadRequestException("原价不能低于售价");
        }
    }
}
