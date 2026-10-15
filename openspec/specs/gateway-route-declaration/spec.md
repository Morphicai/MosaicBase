## Purpose
定义子应用通过 Controller/装饰器声明本地路由和认证语义，不维护逐条 Gateway 路由表。

## Requirements

### Requirement: 子应用通过代码声明本地路由

子应用 SHALL 使用Controller/路由处理器声明本地路径，并通过认证/权限装饰器、中间件或等价的显式校验声明授权语义；接入不要求依赖平台后端框架。平台 SHALL NOT 要求开发者在管理后台逐条登记业务路由。

#### Scenario: 代码路由自动可达
- **WHEN** 子应用新增 `@Controller("list")` 路由并发布
- **THEN** 在其 scope 已启用的情况下，Gateway SHALL 自动按 scope 通配规则转发该本地路径

#### Scenario: 路由语义来自装饰器
- **WHEN** 路由使用 `@AllowAnonymous("external")`、`@AllowAnonymous("internal")`、`@ClientUserAuth()`、`@PermResource()` 或 `@ServiceAuth()`
- **THEN** 系统 SHALL 能识别该路由的访问模式，且目标服务 SHALL 继续执行对应 Guard；Gateway context 中的 plane SHALL 与声明匹配

### Requirement: Manifest 不要求列出全部业务路由

Manifest SHALL 作为自动生成的应用能力摘要，不得要求开发者手工同步 `/list`、`/create-order` 等完整业务路由清单。Gateway 的通配转发 SHALL 不依赖 Manifest 中是否列出某个本地路由。

#### Scenario: Manifest 只包含应用级能力
- **WHEN** 平台拉取子应用 Manifest
- **THEN** Manifest 至少可以提供应用名称、版本、健康检查、入口和权限目录，但不需要包含完整本地路由表

#### Scenario: 权限目录由代码派生
- **WHEN** 子应用使用 `@Perm("namespace:resource:action")` 或 `@PermResource("namespace:resource")`
- **THEN** 基座 SHALL 能从代码声明生成权限目录，用于平台授权和 CI 对账，不要求开发者维护第二份权限清单

### Requirement: 路由认证语义必须完整

业务路由 SHALL 具有明确的认证语义。缺少认证声明或使用非法 scope/本地路径的路由 SHALL 在构建或启动检查中被发现，不得默认作为匿名路由公开。

#### Scenario: 缺少认证声明
- **WHEN** 新增业务路由没有任何允许的认证装饰器
- **THEN** 检查 SHALL 失败并指出路由位置，系统不得把它作为外部匿名接口发布

#### Scenario: 子应用自主增加路由
- **WHEN** 子应用在自己已分配的 scope 内新增合法路由
- **THEN** 它无需再次请求平台逐条审批，重新发布后 Gateway SHALL 自动发现其新路径

#### Scenario: 子应用跨 scope
- **WHEN** 子应用声明超出自身 scope 或平台保留前缀的路径
- **THEN** 构建/启动检查 SHALL 拒绝该声明

#### Scenario: 同一 localPath 的多入口声明
- **WHEN** `/create-order` 同时需要 Admin 和 Service 两种调用方式
- **THEN** 子应用 SHALL 为两种入口提供独立的认证语义或显式的多模式声明，单独的 Anonymous 声明不得覆盖其它入口
