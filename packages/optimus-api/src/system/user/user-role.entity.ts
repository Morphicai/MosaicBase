import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

@Entity("op_sys_user_role")
export class UserRoleEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE })
    id: number;

    @Column({ type: "bigint", name: "user_id", comment: "用户id" })
    userId: number;

    @Column({ type: "bigint", name: "role_id", comment: "角色id" })
    roleId: number;
}
