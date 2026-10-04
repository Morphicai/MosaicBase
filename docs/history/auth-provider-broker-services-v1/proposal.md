# Proposal

## Why

平台已有自有账号模型、RCAM 和会话，但供应商实例关联、方法发现及 Remote Provider 仍是部分实现。需要以 Better Auth 独立微服务完成自定义认证的可验证试点，同时保留平台模型及供应商中立的 SDK/UI。

## What Changes

- 演进 Remote Provider 为带服务身份、事务上下文、签名结果和一次性完成 ticket 的多阶段协议；第三方服务不签发平台会话。
- 新增独立 ESM Better Auth Provider 服务，固定 Better Auth 1.7.6；认证表、TypeORM Adapter 和作用域由该服务维护。
- 接通 Integration→Connection，共用实例配置；Catalog/Management Adapter 规范化方法目录、检查、选择导入与同步。
- 扩展受审核的供应商账号锚点及证明准入，保留 RCAM 的 Domain 唯一别名、补证及冲突规则。
- 明确发布、暂停和安全撤销，统一 public-config 与执行准入；会话刷新保留需要的上游租约边界。
- 管理后台按实例展示方法、四类状态和项目发布；SDK/UI 保留全部路径及 SSR/订阅；Optimus CLI 用于配置到会话的组合验收。
- **BREAKING**：更新 Remote sample 和仓库调用方，移除旧 `/assert` 登录形状及只为旧接口保留的委托。项目未上线，不增加兼容别名。
- 首批社交方式只实施 Google；其它方式可发现但未实现／未验收时不可发布。现有无需邮箱的用户名密码能力继续支持。

## Capabilities

### New Capabilities

- `provider-service-protocol`: 供应商微服务元数据、发现、begin/complete、签名证明、ticket 和取消。
- `better-auth-provider-service`: Better Auth 独立服务、私有模型、TypeORM scope 和受控认证桥接。
- `provider-method-reconciliation`: 统一方法发现、完整性范围、幂等导入、版本化检查与变更同步。
- `agent-auth-provider-acceptance`: CLI 从配置／发布到平台会话及撤销的可组合验收与安全报告。

### Modified Capabilities

- `auth-provider-extension`: 注册的 Remote 服务与部署期 Adapter 共用能力契约和严格信任边界。
- `auth-provider-runtime`: Remote 多阶段认证、方法描述符及统一有效性判定。
- `auth-control-plane`: Integration 关联、共享配置、稳定来源和发布操作。
- `client-identity-directory`: 供应商账号锚点与既有原始身份／别名证明的统一归属。
- `client-session-management`: 新登录发布与会话撤销分开，刷新保留租约。
- `auth-admin-console`: 实例分组、方法目录、检查原因与独立发布管理。

## Impact

涉及 `auth-provider-contract`、`server-sdk`、`auth-provider-remote-sample`、`optimus-api/client-auth`、`auth-sdk`、`auth-ui`、`optimus-ui/auth-console`、`optimus-cli`、统一 TypeORM 迁移和端口目录。新增包为 `@optimus/auth-provider-better-auth-service`，不会进入主服务或浏览器的 Better Auth 运行时依赖。

方案依据：`docs/history/auth/designs/AUTH_BROKER_FINAL_DESIGN.md`、`docs/history/auth/designs/AUTH_BETTER_AUTH_RESEARCH.md`、`docs/history/auth/records/AUTH_ARCHITECTURE_REVIEW_2026-09-30.md`。已有账号归属与 Portal 改动作为基点，仍未完成的真实 Google 验收不会在本变更中伪造完成。
