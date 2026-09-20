import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, UpdateDateColumn } from "typeorm";

export enum OrderFulfillmentStatus {
    PENDING = "pending",
    PROCESSING = "processing",
    SUCCEEDED = "succeeded",
    FAILED = "failed",
}

@Entity("op_biz_order_fulfillment")
@Index(["status", "updateDate"])
export class OrderFulfillmentEntity {
    @PrimaryGeneratedColumn({ type: "bigint" })
    public id: number;

    @Column({ type: "varchar", length: 100, name: "order_no", unique: true })
    public orderNo: string;

    @Column({ type: "varchar", length: 100, name: "product_code" })
    public productCode: string;

    @Column({ type: "varchar", length: 100, name: "fulfillment_key" })
    public fulfillmentKey: string;

    @Column({ type: "simple-enum", enum: OrderFulfillmentStatus, default: OrderFulfillmentStatus.PENDING })
    public status: OrderFulfillmentStatus;

    @Column({ type: "int", default: 0 })
    public attempts: number;

    @Column({ type: "varchar", length: 500, name: "last_error", nullable: true })
    public lastError?: string;

    @Column({ type: "datetime", name: "fulfilled_at", nullable: true })
    public fulfilledAt?: Date;

    @Column({ type: "simple-json", nullable: true })
    public payload?: Record<string, any>;

    @CreateDateColumn({ type: "datetime", name: "create_date" })
    public createDate: Date;

    @UpdateDateColumn({ type: "datetime", name: "update_date" })
    public updateDate: Date;
}
