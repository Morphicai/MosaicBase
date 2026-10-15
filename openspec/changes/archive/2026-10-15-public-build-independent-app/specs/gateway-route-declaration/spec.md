# Spec Delta

## MODIFIED Requirements

### Requirement: 子应用通过代码声明本地路由

子应用 SHALL 使用Controller/路由处理器声明本地路径，并通过认证/权限装饰器、中间件或等价的显式校验声明授权语义；接入不要求依赖平台后端框架。平台 SHALL NOT 要求开发者在管理后台逐条登记业务路由。

#### Scenario: 代码路由自动可达
- **WHEN** 子应用新增 `@Controller("list")` 路由并发布
- **THEN** 在其 scope 已启用的情况下，Gateway SHALL 自动按 scope 通配规则转发该本地路径

#### Scenario: 路由语义来自装饰器
- **WHEN** 路由使用 `@AllowAnonymous("external")`、`@AllowAnonymous("internal")`、`@ClientUserAuth()`、`@PermResource()` 或 `@ServiceAuth()`
- **THEN** 系统 SHALL 能识别该路由的访问模式，且目标服务 SHALL 继续执行对应 Guard；Gateway context 中的 plane SHALL 与声明匹配
