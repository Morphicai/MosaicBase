# Design

## Context

动机见 proposal.md。实现依赖以下现状：

- 仓库页 `repositories-manager.tsx` 已有「连接」和「托管仓库」两张卡片。连接卡片只有创建、探测和启停，没有修改授权范围、操作员或更新凭据的入口；`UpdateRepositoryConnectionDto` 只接受 `enabled`、`credentialToken`、`operatorIds`。托管仓库卡片已有绑定、新建、刷新、描述、解绑和拉取授权。
- `deploy-targets-manager.tsx` 用 `Mode = "targets" | "sources"` 同时承载 `/deploy-targets` 和 `/deploy-sources`；`workspace-shell.tsx` 的导航含「发布来源」。注册页通过 `?register=<repositoryId>` 预选仓库。
- 应用显示名称来自声明快照，三处各自读取：`AppRegistrationService` 列表用 `manifest.displayName ?? row.name`，`DeployHealthService` 直接解析 `manifestJson`，MCP 摘要读同两个字段。应用实体没有覆盖字段。
- 部署目标只有创建、轮换、探测、启停和移除。流程归属的目标由 `ownedTarget()` 按流程选项快照中的名称、驱动、地址和配置比对。
- `previewFromRepository()` 返回 `commitSha`、解析后的声明和 `domainConflicts`，不返回摘要。`syncFromRepository()` 和「重同步 Manifest」已使用 `expectedCommitSha` 与 `expectedManifestDigest`。
- 迁移带 schema 快照（`packages/core/src/migrations/schema/`），最新迁移时间戳为 `1798100000000`。

## Goals / Non-Goals

Goals：

- 新增的写操作全部走现有服务层，权限、事务和引用检查不另起一套。
- 页面之间转移时保留用户已填的非敏感内容。
- 生效显示名称只有一个计算入口。

Non-Goals：

- 不把仓库页改为 Tab，另提变更。
- 不实现 Gitea 和 GitLab 连接的归档。
- 不改 MCP 工具面、Portal 展示来源和运行声明。
- 不回填或迁移历史数据。

## Decisions

### 1. 仓库页保持两张卡片，就地补齐管理操作

连接卡片增加「编辑」（操作员、授权 namespace）和「更新凭据」。托管仓库卡片保持现状，补「管理只读拉取授权」入口，与部署对话框共用同一个授权组件和 `repositories/:id/grants` 接口。

- `UpdateRepositoryConnectionDto` 增加 `namespaces`。提交时用创建连接相同的 Provider 校验重新解析 namespace 并复核远端身份，通过后才写入；失败则保留原配置。
- 更新凭据沿用 `credentialToken` 字段，在 Admin 会话内提交且不回显，提交后自动探测。
- 备选：不允许修改 namespace，要求停用后重建连接。用户成本高，拒绝。
- 备选：更新凭据走一次性登记页。Admin 会话已满足身份要求，不必要。

### 2. 手动来源并入注册流程和应用详情

从 `deploy-targets-manager.tsx` 抽出 `manual-sources-panel.tsx`（列表、新建、编辑、移除、签发 Deploy Key）。注册页手动模式以抽屉呈现该面板；应用详情为手动来源应用提供来源入口，打开时定位到该来源，可编辑但不可移除。`deploy-targets-manager.tsx` 删除 sources 模式，导航移除「发布来源」。

`/deploy-sources` 改为重定向：`?add=1` 到 `/deployments?register=manual&sources=1`，`?source=<id>` 到同一地址并带 `source=<id>`，`?view=connections` 继续到 `/repositories`。

- 备选：保留 `/deploy-sources` 作为二级页面。会留下两套入口，与退出主导航的目标冲突，拒绝。

### 3. 注册时的接入引导与状态恢复

注册页检测不到可选连接或已绑定仓库时显示引导块，跳转 `/repositories?returnTo=<编码后的注册地址>`。`returnTo` 只接受站内路径。注册表单的非敏感字段写入 `sessionStorage` 草稿，键包含 `returnTo`；回到注册页时恢复并提示。仓库与分支必须重新选择，预览失效规则不变。仓库页在连接或绑定就绪后显示「返回注册」入口。

- 备选：把连接表单嵌进注册页。GitHub 接入必须跳转到 GitHub，且会复制一套接入界面，拒绝。

### 4. 「应用部署」更名为「应用管理」

只改 `workspaceNav.items.deployments`、`deployUi.deployments.title` 与说明（中英文）及文档。路由 `/deployments` 和 `platform:deploy:*` 权限不变。

### 5. 部署前核对复用现有两步接口

`previewFromRepository()` 增加返回 `manifestDigest`。部署对话框对托管仓库应用调用预览，与 `app.manifestDigest` 和当前运行部署的 `sourceRevision` 比较，显示「分支最新提交」和「当前运行提交」。声明有变化时显示待同步摘要（名称、域名、来源差异）。

用户确认后依次调用 `PUT apps/:id/manifest`（`expectedCommitSha`、`expectedManifestDigest`）和 `POST apps/:id/deploy`（新摘要、`expectedCommitSha`）。两步分别展示结果；同步成功而部署被拒绝或结果未知时，显示声明已更新与部署未提交的原因，并提供沿用现有恢复语义的重新提交入口。取消不调用同步。手动来源应用跳过这一步。

- 备选：新增一个「同步并部署」的 Core 组合接口。会隐藏中间状态，而现有两步已有各自的幂等与恢复语义，拒绝。

### 6. 显示名称覆盖保存在应用实体

`op_deployable_app` 增加可空列 `display_name_override`，迁移为 `1798200000000-ApplicationDisplayNameOverride.ts`；加列迁移沿用 `1798000000000` 的先例，只带 migration 测试，不新增 schema 快照。新增 `PATCH apps/:id/display-name`，请求体 `{ displayName: string | null }`，权限与注册一致，校验复用声明 `displayName` 的规则。

生效名称按「覆盖 → 声明 `displayName` → `name`」计算，由一个 `effectiveDisplayName(row, manifest)` 提供，列表、健康视图和 MCP 摘要统一使用，并同时返回 `displayNameSource`。同步声明不触碰覆盖列。

- 备选：直接改写快照中的 `displayName`。下次同步会被覆盖，且摘要会变化，拒绝。

### 7. 部署目标改名在同一事务内更新流程快照

新增 `PATCH targets/:id`，请求体 `{ name }`，权限与创建一致。事务内校验 `NAME_RE` 和唯一性，更新目标行，并更新 `op_onboarding_flow.options_json` 中 `target_id` 指向该目标、`resource_type = "target"` 的流程名称快照。所属流程存在 pending 或 unconfirmed 命令时拒绝，返回 `TARGET_RENAME_BUSY`。凭据引用、部署和授权都按 `target_id` 关联，不受影响。

## Risks / Trade-offs

- [`sessionStorage` 草稿在隐私模式或换设备时丢失] → 只需重填非敏感字段，仓库与分支本来就要重选。
- [同步成功但部署失败，出现「声明已更新但未发布」] → 与现在「重同步 Manifest」后再部署的行为一致，界面分别显示两步结果。
- [覆盖名称与声明不一致引起误解] → 界面和 MCP 摘要都标明来源，并可恢复跟随声明。
- [改名与在途流程命令竞争] → 事务锁加忙碌拒绝。
- [新列与历史测试数据] → 列可空、无回填，不影响既有快照。

## Migration Plan

迁移只增加一列，可向前滚动；回滚镜像时旧代码忽略该列，无需回滚。dev 发布沿用备份、校验和源快照与失败自动回滚流程。需要撤销某个覆盖时，把该应用的覆盖列置空即可恢复声明名称。
