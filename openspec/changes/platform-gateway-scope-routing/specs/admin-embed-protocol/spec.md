## MODIFIED Requirements

### Requirement: 基座 iframe 嵌入

管理端 SHALL 提供通用的嵌入宿主，管理子应用的页面和 API SHALL 使用 Admin Plane 的 scope 路径接入，不得直接使用业务服务源地址。iframe、Wujie 和 native module 只是容器差异，不改变管理端身份和目标服务权限校验。

#### Scenario: 菜单接入
- **WHEN** 服务目录中存在已启用的管理应用 scope `order`，且用户持有该应用入口所需权限
- **THEN** 管理基座 SHALL 加载 Admin Plane 的 `/admin/order/*` 入口，页面和 API 均由 Gateway 转发到目标服务

#### Scenario: 无权限不可用
- **WHEN** 用户没有目标服务所需的管理权限
- **THEN** 前端可以隐藏入口，但直接访问 Admin Plane 时目标服务 SHALL 返回 403

#### Scenario: 业务源地址不发送给浏览器
- **WHEN** 管理子应用被加载
- **THEN** 浏览器端配置和响应 SHALL NOT 暴露只能由 Gateway 使用的内部 target 地址
