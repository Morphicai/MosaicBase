import { applyDecorators, SetMetadata } from "@nestjs/common";
import { AllowNoPerm } from "./perm.decorator";

export const ADMIN_SESSION_ACTION = "admin_session_action";
export type AdminSessionAction = "status" | "logout" | "recover";
/** Only these dedicated self-service handlers admit a password-change identity. */
export const AdminSessionAccess = (action: AdminSessionAction) => applyDecorators(
    SetMetadata(ADMIN_SESSION_ACTION, action), AllowNoPerm(),
);
