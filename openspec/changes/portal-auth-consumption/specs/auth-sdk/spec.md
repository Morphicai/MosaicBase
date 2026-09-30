# Spec Delta

## ADDED Requirements

### Requirement: 独立且跨运行环境的 Auth SDK

系统 SHALL 提供独立的 `@optimus/auth-sdk`，以显式 `apiBaseUrl`、`realmKey` 和可注入传输
创建客户端。核心导入及构造 SHALL NOT 读取浏览器全局变量、依赖 React/Next/React Native
或在模块作用域保存当前用户；请求级服务端客户端之间的 Cookie、用户和订阅状态 SHALL 隔离。
本变更 SHALL NOT 发布 `auth-next` 或 `auth-native` 包，也 SHALL NOT 实现原生 token 交付。

#### Scenario: Node 服务端导入
- **WHEN** 在没有 `window`、`document`、`navigator` 和 `localStorage` 的 Node 环境导入 Auth SDK
- **THEN** 导入成功，构造客户端不会触发浏览器副作用或请求

#### Scenario: 请求级隔离
- **WHEN** 同一服务端进程以不同 Realm、Cookie 和 API 入口创建两个 Auth 客户端
- **THEN** 请求头、当前用户和实例状态互不共享

### Requirement: 公开配置与细粒度登录

SDK SHALL 通过 `getConfig()` 消费 Realm 的公开配置，返回当前可用方式的
`connectionKey`、`kind`、`interaction`、展示顺序和安全 Policy，不自行推断供应商或用
环境变量启用方式。SDK SHALL 按 `kind` 选择当前配置中排序最前的可用 Connection，允许调用方用 `connectionKey` 精确指定；它 SHALL 提供 Google redirect、内置密码登录和
允许的注册方法；宿主决定页面导航，SDK 不接受客户端自选 issuer、JWKS、Secret 或 Provider URL。

#### Scenario: 选择 Google Connection
- **WHEN** 公开配置返回 `kind=google` 的已启用 Connection 且调用方传其 `connectionKey`
- **THEN** SDK 调用 Auth begin 并返回授权地址，由宿主／UI 执行跳转

#### Scenario: 未指定 Connection
- **WHEN** 当前 Realm 有多个同类登录方式而调用方未传 `connectionKey`
- **THEN** SDK 依据公开配置的展示顺序选第一个可用方式；同序时按 `connectionKey` 稳定排序，后台仍在 begin 时核实该方式

#### Scenario: 指定方式已不可用
- **WHEN** 调用方指定的 `connectionKey` 不在当前 Realm 的该类公开方式中
- **THEN** SDK 返回 `method_unavailable`，不回退到其它 Connection

#### Scenario: 内置密码登录
- **WHEN** 调用方按公开 Policy 提交 identifier kind/value 与密码
- **THEN** SDK 完成 begin/complete，结果只包含安全用户资料，不持久化密码或平台 token

### Requirement: 可信会话查询与一致结果

SDK SHALL 以统一 `{data,error}` 结果提供 `getUser`、`refreshSession` 和 `signOut`。
网页端登录态 SHALL 由平台 HttpOnly Cookie 承载，SDK 不读取或持久化平台 token。
`getUser` SHALL 调用平台验证当前会话；确认未登录返回 `user:null`，网络／后台故障返回
可识别错误，不把故障当作退出。服务端查询 SHALL 以当前请求的 Cookie 发起且禁止共享缓存。
浏览器 SHALL 优先使用服务端传入的安全初始快照，不从 localStorage 的旧用户资料抢先
覆盖它；无初始快照时保持 `initializing` 直到平台完成核实。

#### Scenario: 服务端已登录首屏
- **WHEN** 服务端客户端使用有效请求 Cookie 调用 `getUser`
- **THEN** 返回经平台核实的最小用户资料，供首份 HTML 渲染，响应不暴露 token

#### Scenario: 服务端 Cookie 过期
- **WHEN** 当前请求的 access Cookie 已过期而 refresh Cookie 有效
- **THEN** 宿主在可写响应头的 Proxy、Route Handler 或 Server Function 完成刷新并透传
  `Set-Cookie`；Server Component 中的 Auth SDK 查询保持只读

#### Scenario: Auth 服务暂不可用
- **WHEN** `getUser` 遇到超时或网络错误
- **THEN** 返回 `unavailable`／可重试错误，不发布 `SIGNED_OUT` 或把未经确认的缓存用户用于授权

#### Scenario: 首次加载无服务端快照
- **WHEN** 浏览器客户端启动时没有 SSR 初始用户快照
- **THEN** 状态保持 `initializing` 直到平台查询结束，不从旧 localStorage 用户缓存宣称已登录

### Requirement: 用户状态变化订阅

浏览器客户端 SHALL 提供 `onAuthStateChange` 及取消订阅，事件至少包括 `INITIALIZED`、
`SIGNED_IN`、`SIGNED_OUT`、`USER_UPDATED` 和 `SESSION_REFRESHED`。事件载荷 SHALL
仅包含不可变的用户安全摘要与状态，不含平台 token、外部 token、密码或 Secret。登录、
退出和成功刷新 SHALL 通知本实例；跨标签仅广播失效信号并重新向平台查询。服务端请求级
客户端 SHALL NOT 启动长期监听器或后台刷新定时器。

#### Scenario: 跨标签退出
- **WHEN** 标签 A 成功退出且标签 B 持有相同站点的 Auth 客户端
- **THEN** B 收到失效通知后重新核实用户并更新状态，不接收 A 的凭据或用户快照

#### Scenario: 取消订阅
- **WHEN** 调用方取消一个订阅后发生状态变化
- **THEN** 该回调不再被调用，其它订阅仍正常收到事件
