import { applyDecorators, SetMetadata } from "@nestjs/common";
import { AuthMode } from "../enums/auth-mode.enum";
import { ANONYMOUS_MODE_KEY, AnonymousMode, setRouteClassification } from "./route-classification.decorator";

export const ALLOW_ANONYMOUS = "allowAnonymous";
/**
 * 允许接口按明确的匿名来源访问。external 可从 Public Plane 进入，internal
 * 只能由受保护的 Internal Plane/基础设施调用，不能把两者混成一个 boolean。
 */
export const AllowAnonymous = (mode: AnonymousMode) => applyDecorators(
  SetMetadata(ALLOW_ANONYMOUS, mode),
  SetMetadata(ANONYMOUS_MODE_KEY, mode),
  SetMetadata("auth_mode", AuthMode.ANONYMOUS),
  setRouteClassification(mode === "internal" ? "internal-anonymous" : "external-anonymous"),
);
