import { Entity, OneToMany, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { RoleLeaderEntity } from "./role-leader.entity";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

@Entity("op_sys_role")
export class RoleEntity {
    @ApiProperty({ description: "id" })
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE })
    id: string;

    @ApiProperty({ description: "角色名称" })
    @Column({ type: "varchar", length: 100, comment: "角色名称", default: "" })
    name: string;

    @ApiProperty({ description: "角色备注" })
    @Column({ type: "varchar", length: 100, default: "", comment: "角色备注" })
    remark: string;

    @ApiProperty({ description: "角色图标标识", nullable: true })
    @Column({ type: "varchar", length: 32, nullable: true })
    icon: string | null;

    @CreateDateColumn({ type: "datetime", name: "create_date", comment: "创建时间" })
    createDate: Date;

    @UpdateDateColumn({ type: "datetime", name: "update_date", comment: "更新时间" })
    updateDate: Date;
}
