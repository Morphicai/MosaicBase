import { applyDecorators, SetMetadata } from "@nestjs/common";
import { setRouteClassification } from "./route-classification.decorator";

/**
 * 标记需要超级管理员权限的路由
 */
export const SUPER_ADMIN_KEY = "superAdmin";
export const RequireSuperAdmin = () => applyDecorators(
  SetMetadata(SUPER_ADMIN_KEY, true),
  setRouteClassification("admin"),
);
