import { Entity, PrimaryGeneratedColumn, JoinColumn, Column, ManyToOne } from "typeorm";
import { ApiProperty } from "@nestjs/swagger";
import { RoleEntity } from "./role.entity";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

@Entity("op_sys_role_leader")
export class RoleLeaderEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE })
    readonly id: number;

    @Column({ type: "bigint", name: "role_id", comment: "role id" })
    roleId: string;

    @ApiProperty({ description: "对应角色下的 Leader，可以有多个（userId）" })
    @Column({ type: "bigint", name: "leader_id", unique: true, comment: "leader id(userId)" })
    leaderId: number;
}
