import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn } from "typeorm";

/**
 * 订单域不可变事件记录。
 * 该实体只由 DatabaseOrderEventSink 追加写入，订单模块不提供更新/删除接口。
 */
@Entity("op_biz_order_event")
@Index(["orderNo", "createDate"])
@Index(["eventType", "createDate"])
export class OrderEventEntity {
    @PrimaryGeneratedColumn({ type: "bigint" })
    public id: number;

    @Column({ type: "varchar", length: 100, nullable: true, name: "order_no" })
    public orderNo?: string | null;

    @Column({ type: "varchar", length: 50, nullable: true, name: "provider_code" })
    public providerCode?: string;

    @Column({ type: "varchar", length: 64, name: "event_type" })
    public eventType: string;

    @Column({ type: "varchar", length: 32, nullable: true, name: "status_before" })
    public statusBefore?: string;

    @Column({ type: "varchar", length: 32, nullable: true, name: "status_after" })
    public statusAfter?: string;

    @Column({ type: "tinyint", width: 1, name: "success" })
    public success: boolean;

    @Column({ type: "varchar", length: 500, nullable: true })
    public reason?: string;

    @Column({ type: "simple-json", nullable: true })
    public payload?: Record<string, any>;

    @CreateDateColumn({ type: "datetime", name: "create_date" })
    public createDate: Date;
}
