import { applyDecorators, SetMetadata } from "@nestjs/common";
import { AllowNoPerm } from "./perm.decorator";

export const ADMIN_SESSION_ACTION = "admin_session_action";
export type AdminSessionAction = "status" | "logout" | "recover" | "link";
/**
 * Only these dedicated self-service handlers admit a password-change identity —
 * except "link" (首次登录绑定): a temporary password credential must never be
 * enough to bind an external identity to the account.
 */
export const AdminSessionAccess = (action: AdminSessionAction) => applyDecorators(
    SetMetadata(ADMIN_SESSION_ACTION, action), AllowNoPerm(),
);
