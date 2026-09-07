import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { UserRoleEntity } from "../user/user-role.entity";
import { ServiceOpsModule } from "../service-ops/service-ops.module";

import { RoleController } from "./role.controller";
import { RoleService } from "./role.service";
import { RoleEntity } from "./entities/role.entity";
import { RoleMenuEntity } from "./entities/role-menu.entity";
import { RoleLeaderEntity } from "./entities/role-leader.entity";

@Module({
    // 授予权限码时要校验命名空间归属，事实源是服务目录（运行期），
    // 不是构建期的 permissions.registry.json
    imports: [
        TypeOrmModule.forFeature([RoleEntity, RoleMenuEntity, UserRoleEntity, RoleLeaderEntity]),
        ServiceOpsModule,
    ],
    providers: [RoleService],
    controllers: [RoleController],
    exports: [RoleService],
})
export class RoleModule {}
