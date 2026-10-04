# Proposal

> 2026-10-02 后续范围：用户已确认首期以插件探测与消费已有供应商配置为目标，[auth-provider-probe-consumption](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/proposal.md) 承接接入界面和平台编排。本文管理 OAuth/上游写入相关剩余任务暂缓；已实施代码和历史验收不改写、不标为全部完成。以下保留原提案内容供追溯。

## Why

现有 Supabase 管理授权已能发现项目、读取认证方式和获取 Publishable Key，但管理员还需要去供应商控制台配置 Google 与回调。需要在认证来源详情中完成受控的上游配置管理，并允许 Provider 提供自己的 React 管理组件，以便后续接入更多供应商。

## What Changes

- 增加供应商设置读取、修改预览、保存和读取验证能力；管理 Token 继续只在服务端使用。
- 增加简单的管理面板描述与部署期 React 组件注册表，按当前 Integration 加载 Provider 的可选自定义组件。
- 平台提供容器、授权状态、权限、保存确认、执行状态和操作记录；组件负责供应商配置内容，通过 props/回调通知父应用刷新。
- 第一批由我们编写 Supabase 的 Google 配置与回调允许列表组件，其他 Provider 可复用契约注册自己的组件。
- 采用有限直接管理范围：第一批第三方只实现 Google；其余方式保留可识别的状态，并提供所选项目的供应商后台入口。管理员在供应商后台配置后通过“同步状态”重新读取，不为完整供应商功能集复制表单。
- 写入后同步方法目录，保留平台开关和项目发布选择，配置改变不能冒用旧登录验证证据。
- **BREAKING**：同步修改内部管理契约与仓库调用方；开发期不添加旧调用形式的兼容层。
- 普通设置采用无持久化审批的预览与保存流程；本次不建设通用表单生成引擎、远程微应用加载、事件总线或插件市场。

## Capabilities

### New Capabilities

- `auth-provider-settings`: 固定供应商实例范围内的上游设置读取、修改预览、权限校验、写入验证、并发检查及审计。

### Modified Capabilities

- `auth-provider-extension`: 声明管理设置操作和可选面板标识，服务端管理契约与前端 React 注册分离。
- `auth-admin-console`: 统一容器加载 Provider React 面板，通过 props/回调感知操作和刷新状态。
- `provider-method-reconciliation`: 上游设置保存后根据已验证结果刷新目录，保留本地开关、发布选择和运行准入。

## Impact

涉及 `packages/auth-provider-contract`、`packages/optimus-api/src/system/client-auth/onboarding`、Credential Store、Provider Source/方法目录，以及 `packages/optimus-ui/src/pages/auth-console` 和 `packages/optimus-cli` 的实际 API 验收。

复用 `auth-provider-extension-protocol` 已实现的授权、项目固定、加密凭据与重连能力。其未完成的授权失效/权限不足状态属于共享前置工作，不再创建另一套管理授权服务。本变更新增上游读写和组件容器；当前不引入新的数据库表或第二套迁移机制。

实现阶段会写入所选 Supabase 测试项目的 Google/回调设置；实际执行前展示明确字段差异。真实 Google 登录需要配对的 Google 应用凭据和其 Supabase 回调配置，不能由 Management OAuth 授权自动推导。
