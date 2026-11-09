import { applyDecorators, SetMetadata } from "@nestjs/common";

/**
 * 子服务本地鉴权装饰器集合——照抄 optimus-api 对应装饰器的最小语义,
 * 不引入包依赖(两边各自演进,不该被一个共享包锁死)。语义对照:
 *   optimus-api                          本服务
 *   @AllowAnonymous("external")                 →  @AllowAnonymous("external")   全放行,不经 introspect
 *   @ClientUserAuth()                 →  @ClientUserAuth()   走 introspect type=client
 *   (默认 ADMIN 模式) + @Perm(code)   →  @Perm(code)         走 introspect type=admin,校验 perms
 *   (默认 ADMIN 模式) + @AllowNoPerm  →  @AllowNoPerm()      走 introspect type=admin,不比对权限码
 *   @RequireSuperAdmin()              →  @RequireSuperAdmin() 走 introspect type=admin,要求超管
 *
 * 与另一子服务的同名文件逐字节相同(键名前缀统一为 business_service:,保持
 * 可 diff);metadata 只在本服务进程内由同包 guard 读取,改前缀不影响跨服务契约。
 */

export const ALLOW_ANONYMOUS_KEY = "business_service:allow_anonymous";
export const CLIENT_USER_AUTH_KEY = "business_service:client_user_auth";
export const PERM_CODE_KEY = "business_service:perm_code";
export const PERM_RESOURCE_KEY = "business_service:perm_resource";
export const ALLOW_NO_PERM_KEY = "business_service:allow_no_perm";
export const SUPER_ADMIN_KEY = "business_service:require_super_admin";
export type AnonymousMode = "external" | "internal";
export const ROUTE_CLASSIFICATION_KEY = "route_classification";
export const SERVICE_AUTH_KEY = "business_service:service_auth";
export const REQUIRED_GRANT_KEY = "business_service:required_grant";

/** 区分公网匿名与内部基础设施匿名，不能用一个 boolean 覆盖两种入口。 */
export const AllowAnonymous = (mode: AnonymousMode) => applyDecorators(
    SetMetadata(ALLOW_ANONYMOUS_KEY, mode),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, `${mode}-anonymous`),
);

/** C 端接口:走 introspect(type=client),只要求 active:true,不比对权限码 */
export const ClientUserAuth = () => applyDecorators(
    SetMetadata(CLIENT_USER_AUTH_KEY, true),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "client"),
);

/** 服务间调用：只接受经 Internal Plane 校验的 service token。 */
export const ServiceAuth = () => applyDecorators(
    SetMetadata(SERVICE_AUTH_KEY, true),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "service"),
);

export const RequireGrant = (grant: string) => applyDecorators(
    SetMetadata(REQUIRED_GRANT_KEY, grant),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "service"),
);

/** 管理端接口:要求 perms 覆盖这个**具体**码(`namespace:resource:action`)。
 *  多数 controller 用 @PermResource 就够,只在推导不出正确动作时才用它覆盖 */
export const Perm = (code: string) => applyDecorators(
    SetMetadata(PERM_CODE_KEY, code),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "admin"),
);

/**
 * 声明这个 controller 管哪个资源(两段 `namespace:resource`),
 * 动作由守卫按 HTTP 方法推导:`GET → read`,其余 → `write`。
 * 与主服务 perm.decorator.ts 的 @PermResource 语义一致,两边必须同步改。
 */
export const PermResource = (resource: string) => applyDecorators(
    SetMetadata(PERM_RESOURCE_KEY, resource),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "admin"),
);

/** 管理端接口:走 introspect(type=admin),已登录即可,不做权限码比对 */
export const AllowNoPerm = () => applyDecorators(
    SetMetadata(ALLOW_NO_PERM_KEY, true),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "admin"),
);

/** 管理端接口:走 introspect(type=admin),必须是超级管理员 */
export const RequireSuperAdmin = () => applyDecorators(
    SetMetadata(SUPER_ADMIN_KEY, true),
    SetMetadata(ROUTE_CLASSIFICATION_KEY, "admin"),
);
