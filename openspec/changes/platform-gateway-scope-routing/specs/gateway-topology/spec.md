## MODIFIED Requirements

### Requirement: 所有外部和内部业务流量经过统一 Gateway

生产环境 SHALL 使用 `optimus-api` 的 Gateway Module 作为 Admin、Public、Internal 三类流量的统一入口。`optimus-next`、Caddy 和业务服务不得各自维护一套绕过 Gateway 的业务转发入口。

#### Scenario: C 端通过 Public Plane 分流
- **WHEN** C 端请求 `/api/order/list`
- **THEN** Gateway SHALL 根据 `scope=order` 将请求转发到 order-service 的本地 `/list` 路由

#### Scenario: 管理端通过 Admin Plane 分流
- **WHEN** 管理端请求 `/admin/order/products`
- **THEN** Gateway SHALL 将请求转发到 order-service 的本地 `/products` 路由，管理端身份由目标服务继续校验

#### Scenario: 服务间通过 Internal Plane 分流
- **WHEN** marketing-service 调用 points-service
- **THEN** 请求 SHALL 经过 Internal Plane，目标服务端口 SHALL NOT 直接暴露给调用方

### Requirement: 已登记服务通过 scope 自动接入

平台 SHALL 只要求登记 `serviceKey`、唯一 `scope`、目标服务和启停状态；新增本地业务路由不需要额外的独立 Gateway 配置。服务停用时，该 scope 的所有入口 SHALL 停止转发。

#### Scenario: 服务自主新增本地路由
- **WHEN** enabled 服务在自己 scope 内新增 `/list`
- **THEN** Gateway 无需人工新增一条路由即可转发对应的 scope 请求

#### Scenario: 停用服务
- **WHEN** 服务目录把 order-service 设为 disabled
- **THEN** `/api/order/*`、`/admin/order/*` 和 `/internal/order/*` SHALL 不再转发到该服务

### Requirement: Zone 和 embed 不直接暴露业务服务

Zone 页面、管理端 embed 和其 API 请求 SHALL 使用 Gateway 的 Public/Admin Plane。业务服务的内部 target 地址只能由 Gateway 或内部平台组件使用。

#### Scenario: Zone 通过统一入口访问
- **WHEN** 用户访问 `/campaign/invite`
- **THEN** 请求 SHALL 由 Gateway 转发到对应 Zone/页面服务，浏览器不得直接访问该服务端口

#### Scenario: 管理端 embed 通过 Admin Plane 加载
- **WHEN** 用户打开某个管理子应用
- **THEN** iframe/Wujie/native 容器加载的页面和 API SHALL 使用 Admin Plane 的统一入口
