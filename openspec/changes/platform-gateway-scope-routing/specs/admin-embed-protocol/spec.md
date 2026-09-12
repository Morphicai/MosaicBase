## MODIFIED Requirements

### Requirement: 管理端子应用通过 Admin Plane 访问

管理端 iframe、Wujie 或 native module 的页面和 API SHALL 使用 Admin Plane 的 scope 路径，不能直接使用业务服务源地址。容器实现不改变 Admin 身份和目标服务的权限校验。

#### Scenario: 管理子应用使用统一入口
- **WHEN** 用户打开 order-service 管理模块
- **THEN** 宿主 SHALL 加载 Admin Plane 地址，并由 Gateway 转发到 order-service；业务服务源地址不得发送给浏览器作为直接 API 基址

#### Scenario: 子应用无权限
- **WHEN** 用户访问 Admin Plane 的业务路径但没有目标服务所需权限
- **THEN** 目标服务 SHALL 返回 403，前端菜单隐藏仍然只是体验优化
