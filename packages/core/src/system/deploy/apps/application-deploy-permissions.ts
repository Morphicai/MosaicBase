import { ForbiddenException } from "@nestjs/common";
import type { EntityManager } from "typeorm";
import { matches } from "@mosaic-base/permission";
import { UserType } from "../../../shared/enums/user.enum";
import { PermService } from "../../perm/perm.service";
import type { AppActor } from "./app-registration.service";

export async function applicationDeployPermissions(permissions: PermService, actor: AppActor, manager?: EntityManager) {
    const type = actor.type ?? UserType.ORDINARY_USER;
    const held = await (manager ? permissions.findUserPermissionCodes(actor.id, type, manager)
        : permissions.findUserPermissionCodes(actor.id, type));
    return (required: string) => held.some(permission => matches(permission, required));
}

export function requireApplicationDeployPermission(can: (required: string) => boolean, required: string) {
    if (!can(required)) throw new ForbiddenException("DEPLOYMENT_ACCESS_DENIED");
}
