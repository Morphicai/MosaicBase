import { Entity, OneToMany, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn } from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { RoleLeaderEntity } from "./role-leader.entity";

@Entity("op_sys_role")
export class RoleEntity {
    @ApiProperty({ description: "id" })
    @PrimaryGeneratedColumn({ type: "bigint" })
    id: string;

    @ApiProperty({ description: "角色名称" })
    @Column({ type: "varchar", length: 100, comment: "角色名称", default: "" })
    name: string;

    @ApiProperty({ description: "角色备注" })
    @Column({ type: "varchar", length: 100, default: "", comment: "角色备注" })
    remark: string;

    @CreateDateColumn({ type: "datetime", name: "create_date", comment: "创建时间" })
    createDate: Date;

    @UpdateDateColumn({ type: "datetime", name: "update_date", comment: "更新时间" })
    updateDate: Date;
}
