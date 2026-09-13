## MODIFIED Requirements

### Requirement: C 端网关路由权威来自服务目录

生产环境的 Gateway SHALL 使用平台服务目录中的 `serviceKey -> scope -> target` 绑定决定 `/api/{scope}/*`、`/{scope}/*` 和其它入口的转发目标，不得依赖与服务目录脱节的静态业务路由表。子应用新增本地路由不需要额外的 Gateway 手工配置。

#### Scenario: 新增子服务的 API 自动可达
- **WHEN** 一个新的业务子服务在服务目录登记唯一 scope `order` 并设为 enabled，且自身新增本地 `/list`
- **THEN** Gateway SHALL 自动把 `/api/order/list` 转发到该服务的 `/list`，不需要平台逐条登记 `/list`

#### Scenario: 未知本地路由不错误回落
- **WHEN** 请求匹配到已启用的 scope，但目标服务没有对应本地路由
- **THEN** 请求 SHALL 到达目标服务并返回 404，Gateway SHALL NOT 把请求回落到其它业务服务

#### Scenario: 停用服务后 scope 停止转发
- **WHEN** 服务目录将服务设为 disabled
- **THEN** 该服务的 Public、Admin、Internal 和页面 scope 入口 SHALL 停止转发

### Requirement: B 端 embed 管理页在生产环境可被浏览器实际加载

B 端 iframe、Wujie 或 native module 的页面和 API SHALL 通过 Admin Plane 的 `/admin/{scope}/*` 入口访问，SHALL NOT 直接使用业务服务源地址。访问控制仍由目标服务的管理端认证和权限码负责。

#### Scenario: 管理子应用经 Admin Plane 加载
- **WHEN** 一个已启用的管理子应用绑定 scope `order`
- **THEN** 管理基座 SHALL 使用 Admin Plane 地址加载其页面和 API，Gateway SHALL 转发到目标服务的本地路径

#### Scenario: 无管理权限返回拒绝
- **WHEN** 用户访问 Admin Plane 的业务路径但没有目标服务所需权限
- **THEN** 目标服务 SHALL 返回 403；前端菜单隐藏只是体验优化，不能代替服务端权限校验

#### Scenario: 业务源地址不暴露给浏览器
- **WHEN** 管理子应用被加载
- **THEN** 浏览器响应和前端配置 SHALL NOT 暴露只能由 Gateway 使用的内部 target 地址
