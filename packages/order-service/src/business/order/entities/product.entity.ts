import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

export enum ProductStatus {
    ACTIVE = "active",
    INACTIVE = "inactive",
}

@Entity("op_biz_product")
@Index(["status"])
export class ProductEntity {
    @PrimaryGeneratedColumn({ type: "bigint" })
    public id: number;

    @Column({ type: "varchar", length: 100, name: "product_code", unique: true })
    public productCode: string;

    @Column({ type: "varchar", length: 200, name: "product_name" })
    public productName: string;

    @Column({ type: "varchar", length: 32, name: "product_type", default: "service" })
    public productType: string;

    @Column({ type: "decimal", precision: 10, scale: 2, name: "price" })
    public price: number;

    @Column({ type: "decimal", precision: 10, scale: 2, name: "original_price" })
    public originalPrice: number;

    @Column({ type: "varchar", length: 3, default: "CNY" })
    public currency: string;

    @Column({ type: "simple-enum", enum: ProductStatus, default: ProductStatus.INACTIVE })
    public status: ProductStatus;

    @Column({ type: "varchar", length: 100, name: "fulfillment_key" })
    public fulfillmentKey: string;

    @Column({ type: "int", default: 1 })
    public version: number;

    @Column({ type: "simple-json", nullable: true })
    public metadata?: Record<string, any>;

    @Column({ type: "tinyint", width: 1, name: "is_built_in", default: 0 })
    public isBuiltIn: boolean;

    @Column({ type: "varchar", length: 500, nullable: true })
    public description?: string;

    @CreateDateColumn({ type: "datetime", name: "create_date" })
    public createDate: Date;

    @UpdateDateColumn({ type: "datetime", name: "update_date" })
    public updateDate: Date;
}
