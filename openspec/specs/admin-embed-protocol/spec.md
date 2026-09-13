# admin-embed-protocol Specification

## Purpose
定义管理基座加载子应用的协议。iframe/Wujie/native 只是承载方式，安全边界是 Admin Plane 和
目标服务的认证/权限 Guard。

## Requirements

### Requirement: 管理入口使用 Gateway Admin Plane

服务目录中的 scoped embed 入口 SHALL 生成 `/admin/{scope}/*` Gateway 地址，不得向浏览器返回
业务服务内部 `baseUrl`。管理页面和 API SHALL 使用同一 Admin Plane。

#### Scenario: 入口加载
- **WHEN** 用户持有入口权限并打开 order 管理菜单
- **THEN** 容器 SHALL 加载 `/admin/order/`，Gateway 转发到 order target

#### Scenario: 无入口权限
- **WHEN** 用户不持有入口权限码
- **THEN** 菜单隐藏，直达入口仍由目标服务返回 403

### Requirement: 握手协议

基座与子应用 SHALL 按 ready → handshake 时序握手，token/user/perms/locale/theme 经
postMessage 定向下发；双方 SHALL 校验对方 origin。

#### Scenario: origin 不匹配
- **WHEN** 收到非登记 origin 的消息
- **THEN** 消息被丢弃，不下发任何 token

### Requirement: 子应用侧 SDK

`@optimus/admin-embed` SHALL 提供带超时的 `init({baseOrigin})`、`onTokenRefresh(cb)` 和
 `requestToken()`；直接打开子应用时 SHALL 降级而不是获得管理 token。

#### Scenario: 直接打开降级
- **WHEN** 子应用不在管理基座 iframe 中
- **THEN** `init` SHALL 超时拒绝，且不得下发管理 token
