import { applyDecorators, SetMetadata } from "@nestjs/common";
import { setRouteClassification } from "./route-classification.decorator";

/**
 * 接口 允许 无权限访问
 */
export const ALLOW_NO_PERM = "allowNoPerm";

export const AllowNoPerm = () => applyDecorators(SetMetadata(ALLOW_NO_PERM, true), setRouteClassification("admin"));

/**
 * 声明接口所需的**具体**权限码，形如 `namespace:resource:action`。
 *
 * 用法：`@Perm("platform:content:read")`。类级方法级都能挂，方法级优先。
 * 绝大多数 controller 不该用它——用 `@PermResource` 让动作自动推导，
 * 只有推导不出正确动作时（如用 POST 实现的查询）才在方法上显式覆盖。
 *
 * ADMIN 模式接口默认拒绝（fail-closed，见 unified-auth.guard.ts）：
 * 既没有 `@PermResource`/`@Perm`、也没有 `@AllowNoPerm`/`@RequireSuperAdmin`
 * 的接口一律 403。忘记声明的后果应该是报错，不该是放行。
 */
export const PERM_CODE_KEY = "permCode";

export const Perm = (code: string) => applyDecorators(SetMetadata(PERM_CODE_KEY, code), setRouteClassification("admin"));

/**
 * 声明这个 controller 管哪个**资源**（两段：`namespace:resource`），
 * 动作由守卫按 HTTP 方法推导：`GET → read`，其余 → `write`。
 *
 * ```ts
 * @PermResource("platform:content")
 * class ArticleController {
 *   @Get("list")     // → 需要 platform:content:read
 *   @Delete(":id")   // → 需要 platform:content:write
 * }
 * ```
 *
 * 为什么不把动作写死在每个方法上：166 个管理端端点里 **145 个靠类级声明覆盖**。
 * 展开成方法级就是 145 个新装饰器、145 次判断机会，而且此后每加一个接口
 * 都要记得写对动作——漏了不会报错，只会悄悄要求了错误的权限。
 * 推导规则放在守卫里，新接口自动正确。
 *
 * 推导偏严不偏松：把读误判成写，后果是只读角色少一个功能；
 * 反过来才会开口子，而 GET 做写操作本身就是该修的反模式。
 */
export const PERM_RESOURCE_KEY = "permResource";

export const PermResource = (resource: string) => applyDecorators(SetMetadata(PERM_RESOURCE_KEY, resource), setRouteClassification("admin"));
