import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn, Index } from "typeorm";
import { ApiProperty } from "@nestjs/swagger";

/**
 * 订单状态枚举
 */
export enum OrderStatus {
    /** 待支付 */
    PENDING = "pending",
    /** 已支付 */
    PAID = "paid",
    /** 已确认收货 */
    CONFIRMED = "confirmed",
}

/**
 * 订单实体
 */
@Entity("op_biz_order")
@Index(["uid"])
@Index(["status"])
export class OrderEntity {
    @ApiProperty({ description: "订单ID" })
    @PrimaryGeneratedColumn({ type: "bigint" })
    public id: number;

    @ApiProperty({ description: "订单号（唯一）" })
    @Column({ type: "varchar", length: 100, unique: true, name: "order_no", comment: "订单号" })
    public orderNo: string;

    @ApiProperty({ description: "用户ID" })
    @Column({ type: "varchar", length: 100, comment: "用户ID" })
    public uid: string;

    @ApiProperty({ description: "产品ID" })
    @Column({ type: "varchar", length: 100, name: "product_id", comment: "商品代码" })
    public productId: string;

    @Column({ type: "simple-json", nullable: true, name: "product_snapshot", comment: "下单时商品快照" })
    public productSnapshot?: Record<string, any>;

    @ApiProperty({ description: "订单金额" })
    @Column({ type: "decimal", precision: 10, scale: 2, comment: "订单金额" })
    public amount: number;

    @ApiProperty({ description: "订单状态", enum: OrderStatus })
    @Column({
        type: "simple-enum",
        enum: OrderStatus,
        default: OrderStatus.PENDING,
        comment: "订单状态: pending-待支付, paid-已支付, confirmed-已确认收货",
    })
    public status: OrderStatus;

    @ApiProperty({ description: "游戏订单号", required: false })
    @Column({ type: "varchar", length: 100, nullable: true, name: "cp_order_no", comment: "游戏订单号" })
    public cpOrderNo?: string;

    @ApiProperty({ description: "支付渠道订单号", required: false })
    @Column({ type: "varchar", length: 100, nullable: true, name: "channel_order_no", comment: "支付渠道订单号" })
    public channelOrderNo?: string;

    @ApiProperty({ description: "支付供应商代码", required: false })
    @Column({ type: "varchar", length: 50, nullable: true, name: "pay_type", comment: "支付供应商代码" })
    public payType?: string;

    @ApiProperty({ description: "支付时间", required: false })
    @Column({ type: "datetime", nullable: true, name: "pay_time", comment: "支付时间" })
    public payTime?: Date;

    @ApiProperty({ description: "确认收货时间", required: false })
    @Column({ type: "datetime", nullable: true, name: "confirm_time", comment: "确认收货时间" })
    public confirmTime?: Date;

    @ApiProperty({ description: "角色名", required: false })
    @Column({ type: "varchar", length: 100, nullable: true, name: "role_name", comment: "角色名" })
    public roleName?: string;

    @ApiProperty({ description: "区服名", required: false })
    @Column({ type: "varchar", length: 100, nullable: true, name: "server_name", comment: "区服名" })
    public serverName?: string;

    @ApiProperty({ description: "扩展参数（JSON格式）", required: false })
    @Column({ type: "simple-json", nullable: true, name: "extras_params", comment: "扩展参数" })
    public extrasParams?: Record<string, any>;

    @ApiProperty({ description: "创建时间" })
    @CreateDateColumn({ type: "datetime", name: "create_date", comment: "创建时间" })
    public createDate: Date;

    @ApiProperty({ description: "更新时间" })
    @UpdateDateColumn({ type: "datetime", name: "update_date", comment: "更新时间" })
    public updateDate: Date;
}
