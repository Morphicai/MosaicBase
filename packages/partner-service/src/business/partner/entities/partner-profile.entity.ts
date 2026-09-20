import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn, Index } from "typeorm";
import { PartnerStatus } from "../enums/partner-status.enum";
import { StarLevel } from "../enums/star-level.enum";
import { UserSource } from "../../../shared/interfaces/user-identity.interface";

@Entity("op_biz_partner_profile")
export class PartnerProfileEntity {
    @PrimaryGeneratedColumn({ type: "bigint", name: "partner_id" })
    partnerId: string;

    // 新字段：通用用户标识
    @Column({ type: "varchar", length: 255, name: "user_id" })
    @Index()
    userId: string;

    // 2026-08-24 起加入合伙人计划统一走自己的 client-user cookie 会话(见
    // partner.controller.ts 鉴权改造记录),不再有真实的外部 WeMade 调用方,
    // 默认值改回 INTERNAL 才对得上实际数据来源
    @Column({
        type: "varchar",
        length: 50,
        default: UserSource.INTERNAL,
        name: "user_source",
    })
    @Index()
    userSource: UserSource;

    // 旧字段：保留用于向后兼容
    @Column({ type: "varchar", length: 100, nullable: true })
    @Index()
    uid: string;

    @Column({ type: "varchar", length: 100, nullable: true })
    @Index()
    username: string;

    // 注意：unique: true 会自动创建唯一索引，无需额外的 @Index()
    @Column({ type: "varchar", length: 32, unique: true, name: "partner_code" })
    partnerCode: string;

    @Column({
        type: "simple-enum",
        enum: PartnerStatus,
        default: PartnerStatus.ACTIVE,
    })
    status: PartnerStatus;

    @Column({
        type: "varchar",
        length: 16,
        default: StarLevel.NEW,
        name: "current_star",
    })
    currentStar: StarLevel;

    @Column({ type: "bigint", default: 0, name: "total_mira" })
    totalMira: string;

    @CreateDateColumn({ type: "datetime", name: "join_time" })
    joinTime: Date;

    @UpdateDateColumn({ type: "datetime", name: "last_update_time" })
    lastUpdateTime: Date;

    @Column({ type: "varchar", length: 255, nullable: true })
    remark: string;

    @Column({ type: "simple-json", nullable: true, name: "extra_data" })
    extraData: Record<string, any>;

    @Column({ type: "varchar", length: 100, nullable: true, name: "team_name" })
    teamName: string;
}
