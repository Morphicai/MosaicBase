# Proposal

## Why

当前共享 RepositoryProvider 已支持 `gitea`、`github`、`gitlab`，GitHub App 与 Gitea/GitLab token 也已有服务端基础，但已授权 Agent 在空实例上只能看到空的 repositories/targets/applications，无法发现可用 Provider、认证策略或 Target Driver，更不能以统一、安全、可恢复的方式完成首次接入。现有部署工具已覆盖基础生命周期，本变更需要补齐它们之前的 Provider 中立 setup 层，而不是再做一套 GitHub 专用初始化。

## What Changes

- 在统一 OAuth `/mcp` 只增加八个通用 setup 工具：读取版本化能力目录、启动/查询/推进持久化 onboarding、列出已配置连接、发现 namespace/仓库并绑定，以及通过同一 setup 动作面创建、探测和启用 flow-owned Target。目录描述 Provider/Driver、displayName、认证策略、能力、严格 options schema、可跳过的不适用阶段和实例约束；新增 Provider/Driver 不新增 MCP 工具，fake 不进入生产目录，首版不增加建仓、push、PR 或 Provider 专用工具。
- 明确区分“实例支持的目录”和“当前已配置资源”：目录在零连接、零 Target 时仍完整可用；连接列表和既有 `deploy_list_targets` 只报告实际配置及实时状态。既有 14 个 `deploy_*` 生命周期工具及其权限、部署、授权和运行控制语义保持不变。
- 建立通用持久化状态机 `STARTED → WAITING_EXTERNAL_AUTHORIZATION → CREDENTIAL_STORED → IDENTITY_VERIFIED → SCOPE_CONFIGURED → READY`，并覆盖 `EXPIRED`、`REVOKED`、`DISABLED`、`FAILED`。GitHub 创建 App 与安装两段外部授权、Gitea/GitLab token 登记都映射到同一状态、flowId/commandId、revision 和恢复协议；首版 MCP 的 `REVOKED` 为终态，只指向既有受治理 Admin 恢复，不提供轮换或 reauthorize。
- token、App 私钥、client/webhook secret 只能经一次性受保护浏览器登记或 Provider 回调直接进入 Core；MCP 参数、结果、错误和审计不得承载秘密值。setup 仅返回必要的 opaque `secretRef`、状态和安全下一步，秘密读写通过可替换的 Core SPI 隔离。
- onboarding SPI 复用并对齐现有 RepositoryProvider contract/factory、ManagedRepositoriesService、GitHubAppsService、DeploySupplierDriver、DeployDriverRegistry 和 DeployTargetService；provider/driver options 使用严格 discriminated schema，不接受任意 config bag。统一 namespace 支持 GitHub org、Gitea user/org、GitLab group/subgroup/user；GitLab 的发现、绑定和分支/提交/manifest 读取均按 kind 分派，user 不走 group API。既有连接和绑定通过独立迁移补齐实例身份、namespace 元数据、唯一约束并 reverify，不增加运行时 legacy 分支。
- 新增独立 `platform:deploy:bootstrap` OAuth scope 和独立 Consent；start/advance、Target 写及其他 setup 写要求实时 bootstrap 业务权限及当前超级管理员边界。`deploy_bind_repository` 是唯一权限例外：deploy write + 当前连接 operator + 所选 namespace 权限也可绑定，但不能 start/advance、修改 operatorIds 或写 Target；bootstrap + 超管同样可绑定。普通 operator 或应用部署权限不隐式获得其他 setup 能力。
- 仓库连接 READY 证明当前实例、身份、版本及显式 namespace 已复核，并可读发现和绑定。目录声明只读 Deploy Key 机制；连接和绑定都不授予仓库写权。交付授权只在既有 `deploy_grant_repository_target` 的仓库×Target 边界内执行并读回核实。
- 把限流与 retryAfter、稳定错误、flow/catalog 版本兼容、实例身份、回调/重放安全、审计白名单、权限收回和不确定外部结果恢复写成验收契约。只有新 start 校验当前 catalog；既有 start/advance/bind 命令在实时授权和形状检查后优先按 fingerprint 恢复，在途 advance 使用锁定的 flowVersion/schema，Adapter 不兼容进入明确终态并有受治理对账路径。
- 不开放任意 Admin API/供应商代理、秘密读取、泛化删除或集成审批；webhook 仅为可选能力，未配置或不可用时不得阻塞手动部署。轮换、reauthorize 和更多 Provider/Driver 只保留扩展点，不在首版实现。
- 明确外部代码工具与 Mosaic 的组合边界：代码开发、建仓、push、PR 由 GitHub/Gitea/GitLab MCP 等外部工具完成，Mosaic 仅返回不含凭据的安全 handoff 引用并复用既有 register/grant/deploy/status。当前 change 只负责 setup，不宣称单独完成全部应用交付。
- 将同名应用注册、manifest 同步/新 digest 部署和必需环境/秘密配置的既有生命周期缺口留给独立小型 `complete-application-delivery-mcp`，最小规划 `deploy_sync_application`、非秘密配置及 app/env/key 一次性秘密登记；真实宣传页前必须完成，本 change 不提前实现。
- Admin 手动 GitHub App 创建与 MCP 共享服务端回调地址解析。仓库管理提供按状态重新打开、取消待办、查看安装和关联仓库、停用或恢复 Mosaic 连接，并提供 GitHub 安装管理入口。
- 本地契约、迁移、OAuth/MCP 和安全测试与真实 GitHub/Gitea/GitLab/Coolify 验收分开记录；真实宣传页和博客继续后置，不以 fake、历史验收或本地构建冒充真实闭环。

## Capabilities

### New Capabilities

- `deployment-onboarding-mcp`: Provider/Driver 中立的能力发现、持久化接入流程、受保护秘密登记、namespace/仓库绑定、Target 创建/探测/启用，以及对应授权、恢复、安全和审计边界。

### Modified Capabilities

- `cms-oauth-server`: 将 bootstrap scope 纳入 discovery、DCR、resource grant 和独立 Consent，保持旧授权和普通部署写权限不扩权。
- `cms-mcp-server`: 将统一工具发现、实时权限、稳定错误和审计要求扩展到 setup 工具，并保持现有 CMS 与部署工具语义。
- `application-lifecycle-mcp`: 保留既有 14 个工具，同时允许独立的受治理 setup 工具创建连接/Target；区分生命周期 DTO 的凭据引用禁令与 setup 登记回执允许的 opaque secretRef，并明确 setup/外部代码工具/后续完整交付 change 的组合边界。
- `managed-repository-access`: 将共享 Provider、实例身份和 namespace 要求完整对齐 GitHub/Gitea/GitLab，补充可扩展层级 namespace、GitLab kind-aware 访问、持续撤权语义及只读 clone 凭据扩展点。

## Impact

- **规划基线**：本地 `main` 与当前 HEAD 均为 `2b4f650d4dc2dbc302fbb220d3519de21f6e49be`；本次仅提交 OpenSpec artifacts 供评审，不修改实现、不 commit/push。
- **Core/MCP/OAuth**：工具 Registry、setup 适配器、错误/限流/审计、OAuth scope 与 Consent，以及实时身份权限检查。
- **仓库与 Target**：`@mosaic-base/repository-provider` 的增量 onboarding 描述/SPI、Core 连接与 GitHub App 流程适配、通用持久化 flow/命令迁移、既有连接/绑定身份与 namespace 数据迁移和 reverify、Driver 描述目录及 Target 内部 secretRef 创建路径。
- **安全与数据**：复用 SecretsService/OperationLog/PermService，新增非秘密 flow、命令、回调和登记票据持久化；生产保持 `DB_SYNCHRONIZE=false`，不要求重写现有部署域。
- **文档与验收**：实施时同步 SDK、部署接入指南和验收脚本，记录空实例 setup 到既有部署工具的组合证据及外部 push 后重复部署的后续依赖。本地完成只证明实际运行的契约；真实三 Provider 与 Coolify 是独立外部验收门禁，真实宣传页还必须等待 `complete-application-delivery-mcp`，现有宣传页/博客不在本变更交付。
