import { Column, Entity, PrimaryGeneratedColumn } from "typeorm";

const PRIMARY_TYPE = process.env.DATABASE_PROVIDER === "sqlite" || (!process.env.DATABASE_PROVIDER && !process.env.DATABASE_HOST) ? "integer" : "bigint";

@Entity("op_sys_role_menu")
export class RoleMenuEntity {
    @PrimaryGeneratedColumn({ type: PRIMARY_TYPE })
    id: string;

    @Column({ type: "bigint", name: "role_id", comment: "角色 id" })
    roleId: string;

    @Column({ type: "varchar", length: 255, name: "permission_code", comment: "权限编码" })
    permissionCode: string;
}
