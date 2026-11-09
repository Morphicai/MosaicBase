## MODIFIED Requirements

### Requirement: 管理入口使用 Gateway Admin Plane

服务目录中的 scoped embed 入口 SHALL 生成 `/admin/{scope}/*` Gateway 地址，不得向浏览器返回
业务服务内部 `baseUrl`。管理页面、相对静态资源和 API SHALL 使用同一 Admin Plane；目标服务
本地静态资源挂载和 API 路由前缀 SHALL 与服务目录的 `gatewayTargets.admin.basePath` 一致。

#### Scenario: 入口加载
- **WHEN** 用户持有入口权限并打开 order 管理菜单
- **THEN** 容器 SHALL 加载 `/admin/order/`，Gateway 转发到 order target，HTML 引用的静态资源 SHALL 继续经 Gateway 可达

#### Scenario: 无入口权限
- **WHEN** 用户不持有入口权限码
- **THEN** 菜单隐藏，直达入口仍由目标服务返回 403

#### Scenario: 根路径 API 服务的 embed
- **WHEN** marketing-service 的本地 API 位于根路径而静态文件位于构建产物的 admin 目录
- **THEN** `/admin/marketing/` 和 `/admin/marketing/dashboard` SHALL 均可用，不得要求 API 额外增加 `/admin` 本地前缀
