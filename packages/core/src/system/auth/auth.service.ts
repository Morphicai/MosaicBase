import { Inject, Injectable } from "@nestjs/common";

import { UserService } from "../user/user.service";
import { RoleService } from "../role/role.service";
import { PermService } from "../perm/perm.service";
import { UserStatus } from "../../shared/enums/user.enum";

@Injectable()
export class AuthService {
    constructor(
        @Inject(UserService)
        private readonly userService: UserService,
        @Inject(RoleService)
        private readonly roleService: RoleService,
        @Inject(PermService)
        private readonly permService: PermService,
    ) {}

    async validateUser(payload: { id: string }): Promise<any> {
        const user = await this.userService.findOneById(payload.id);
        if (!user?.id || user.status !== UserStatus.NORMAL) return null;
        const [roleIds, leaderRoleIds] = await Promise.all([
            this.roleService.findRoleIdsByUserId(+payload.id),
            this.roleService.findRoleByLeader(payload.id),
        ]);

        // Get permission codes for the user
        const permissionCodes = await this.permService.findUserPermissionCodes(payload.id, user.type);

        return {
            ...user,
            roleIds,
            leaderRoleIds,
            perms: permissionCodes,
        };
    }
}
