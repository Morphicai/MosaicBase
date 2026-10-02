# Proposal

## Why

当前认证接入同时包含管理 OAuth、上游配置编辑、Key 创建和认证消费，导致平台解释供应商字段与权限，已有供应商项目也被迫进入管理授权流程。需要落实已确认边界：插件负责连接引导、按需探测和认证执行，平台消费统一结果并管理登录路径、账号归属与业务 Session。

## What Changes

- 将现有 Config/Onboarding、Probe 与 Runtime 接入统一的供应商插件登记；扩展现有契约和注册表，不增加第二套授权协议或通用表单引擎。
- 插件返回固定供应商范围、连接状态、方法目录、配置检查、缺项动作、检查时间、配置版本与完整性。平台只添加部署支持、真实试登录、本地开关和 Realm 发布状态。
- 将方法导入的运行配置构造、公开配置白名单及供应商检查下沉到插件；平台保留身份源不可替换、事务、权限、输出安全和发布准入规则。
- Supabase 复用 `/auth/v1/settings` Probe，读取已有项目的公开认证开关；运行公共客户端 Key 由插件引导提供，优先 Publishable Key，明确支持上游仍有效的 anon 公共 Key，拒绝 service_role/secret Key，不依赖管理授权或自动创建 Key。
- Auth0 增加有界 OIDC Discovery/JWKS 检查，默认提供托管登录路径；内部第三方目录标为未知/部分，不通过猜测或抓取登录页枚举。已明确配置的 Google Connection 可逐条试登录，不能由 hint 生成身份可信证据。
- 后台复用可信 React 插件注册表，改为「接入与检查」，提供连接表单、供应商后台入口、重新检查和试登录，平台主流程不包含 Google 应用 Secret 编辑、管理 OAuth 或上游写入。
- **BREAKING**：统一供应商状态获取 API 与现有调用方，移除旧 rediscover 委托/管理入口及默认装配，不为旧 API、字段和测试配置增加兼容分支。现有 Runtime Driver 作为插件内部实现复用。
- 使用当前 dev 和现有 Optimus CLI 验收配置、探测、方法接入、验证、发布及 SDK/UI 消费；不新增 CI 或环境编排。
- 本变更承接 `auth-provider-extension-protocol` 的探测/插件基础及 `auth-provider-management-panels` 的界面容器；旧管理生命周期、上游写入和 Key 自动创建的待办暂缓，历史通过项和失败证据不改写、不冒充完成。

## Capabilities

### New Capabilities

无，扩展现有能力。

### Modified Capabilities

- `auth-provider-extension`: 定义统一检查结果、插件接入引导和安全方法配置生成，明确供应商与平台职责。
- `provider-method-reconciliation`: 以低权限探测产生有范围的目录，区分探测、执行支持、试登录与发布，准确表达 Auth0 目录限制。
- `auth-admin-console`: 统一容器加载插件接入界面，移除首期管理授权/上游编辑流程，以服务端重读感知结果。
- `supabase-client-authentication`: 支持插件提供的公共客户端 Key 完成探测和现有 Google PKCE 认证，禁止管理/特权 Key 替代。

## Impact

- `packages/auth-provider-contract`：在现有扩展入口收敛 Config/Probe/Runtime 描述，增加安全检查结果、动作和方法配置契约。
- `packages/optimus-api/src/system/client-auth/onboarding`：注册、连接配置、目录、刷新、方法导入；`AuthProviderSourceService` 的供应商检查转由插件执行；`ClientAuthModule` 移除首期管理模块默认装配。
- `packages/optimus-ui/src/pages/auth-console` 与 `src/apis/auth.js`：插件接入容器、供应商表单、目录和调用方同步。
- `packages/auth-sdk`、`packages/auth-ui` 与 Portal：沿用统一登录方法消费；增加必要回归，不引入供应商 SDK、React 到核心契约或浏览器假设。
- Integration/Connection/Realm Binding、Credential Store、RCAM 与 Session 复用。预计没有新表；必要结构修改仅通过统一 TypeORM 迁移。规划阶段不修改业务代码、凭据或 dev 数据。
