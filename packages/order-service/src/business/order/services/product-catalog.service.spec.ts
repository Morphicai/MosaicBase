import { ConflictException, BadRequestException } from "@nestjs/common";
import { ProductCatalogService } from "./product-catalog.service";
import { ProductStatus } from "../entities/product.entity";

const product = (overrides: Record<string, any> = {}) => ({
    id: 1,
    productCode: "PRODUCT_A",
    productName: "Product A",
    productType: "service",
    price: 10,
    originalPrice: 10,
    currency: "CNY",
    status: ProductStatus.INACTIVE,
    fulfillmentKey: "fulfill-a",
    version: 1,
    isBuiltIn: false,
    ...overrides,
});

const repository = (existing: any = null) => ({
    findOne: jest.fn().mockResolvedValue(existing),
    create: jest.fn((value) => value),
    save: jest.fn(async (value) => ({ ...product(), ...value, id: value.id || 1, createDate: new Date(), updateDate: new Date() })),
});

const dto = (overrides: Record<string, any> = {}) => ({
    productCode: "PRODUCT_A",
    productName: "Product A",
    price: 10,
    originalPrice: 12,
    currency: "CNY",
    fulfillmentKey: "fulfill-a",
    ...overrides,
});

describe("ProductCatalogService", () => {
    it("creates an inactive product from the catalog data", async () => {
        const repo = repository();
        const service = new ProductCatalogService(repo as any, { hasHandler: () => true } as any);
        const result = await service.create(dto());
        expect(result.data.productCode).toBe("PRODUCT_A");
        expect(result.data.status).toBe(ProductStatus.INACTIVE);
        expect(repo.save).toHaveBeenCalled();
    });

    it("rejects duplicate product codes", async () => {
        const service = new ProductCatalogService(repository(product()) as any, { hasHandler: () => true } as any);
        await expect(service.create(dto())).rejects.toBeInstanceOf(ConflictException);
    });

    it("rejects an active product without a fulfillment handler", async () => {
        const service = new ProductCatalogService(repository() as any, { hasHandler: () => false } as any);
        await expect(service.create(dto({ status: ProductStatus.ACTIVE }))).rejects.toBeInstanceOf(BadRequestException);
    });

    it("allows an inactive draft before its fulfillment handler is registered", async () => {
        const repo = repository();
        const service = new ProductCatalogService(repo as any, { hasHandler: () => false } as any);
        await expect(service.create(dto({ fulfillmentKey: "future-handler" }))).resolves.toMatchObject({
            data: { status: ProductStatus.INACTIVE },
        });
    });

    it("does not allow an active product to change to an unknown fulfillment handler", async () => {
        const existing = product({ status: ProductStatus.ACTIVE });
        const repo = {
            findOne: jest.fn().mockResolvedValue(existing),
            save: jest.fn(),
        };
        const service = new ProductCatalogService(repo as any, { hasHandler: () => false } as any);
        await expect(service.update(existing.id, {
            productName: existing.productName,
            price: existing.price,
            fulfillmentKey: "future-handler",
        } as any)).rejects.toThrow(/不能上架/);
        expect(repo.save).not.toHaveBeenCalled();
    });

    it("keeps the stable product code when an update payload tries to add one", async () => {
        const existing = product({ status: ProductStatus.INACTIVE });
        const repo = {
            findOne: jest.fn().mockResolvedValue(existing),
            save: jest.fn().mockImplementation(async (value) => value),
        };
        const service = new ProductCatalogService(repo as any, { hasHandler: () => true } as any);
        await service.update(existing.id, {
            productCode: "ATTACKER_CODE",
            productName: "Renamed",
            price: 8,
            fulfillmentKey: "fulfill-a",
        } as any);
        expect(repo.save).toHaveBeenCalledWith(expect.objectContaining({
            productCode: "PRODUCT_A",
            productName: "Renamed",
        }));
    });

    it("rejects a price lower than the original price", async () => {
        const service = new ProductCatalogService(repository() as any, { hasHandler: () => true } as any);
        await expect(service.create(dto({ price: 13, originalPrice: 12 }))).rejects.toThrow("原价不能低于售价");
    });
});
