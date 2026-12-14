# Tasks

## 1. 仓库页管理操作

- [x] 1.1 扩展 `UpdateRepositoryConnectionDto` 与 `ManagedRepositoriesService.updateConnection()` 支持 `namespaces`，提交前用创建连接相同的 Provider 校验复核；Core 测试覆盖越界 namespace 被拒绝且原配置保留。
- [x] 1.2 连接卡片增加「编辑」（操作员、授权 namespace）和「更新凭据」对话框，更新凭据后自动探测；Admin 测试覆盖提交字段、错误展示和只读用户不可见。
- [x] 1.3 托管仓库卡片补齐「管理只读拉取授权」入口，与部署对话框共用同一个授权组件和接口；Admin 测试覆盖两处显示并修改同一批记录。
- [x] 1.4 Gitea 和 GitLab 连接不显示归档，GitHub App 连接保留清理记录；更新 `managed-repository-access` 相关测试并通过。
- [x] 1.5 更新 `docs/DEPLOY_APPLICATION_GUIDE.md` 仓库章节，说明两张卡片各自的管理操作和归档范围；`pnpm check:docs` 通过。

## 2. 注册、手动来源与命名

- [x] 2.1 抽出 `manual-sources-panel.tsx`（列表、新建、编辑、移除、签发 Deploy Key），`deploy-targets-manager.tsx` 删除 sources 模式；`/deploy-sources` 按 design 的映射重定向；导航移除「发布来源」；Admin 测试覆盖三种重定向。
- [x] 2.2 注册页手动模式接入来源面板（选择器与「管理已有来源」），仍被引用的来源显示引用它的应用且不能移除；Admin 测试覆盖引用中的来源不可移除。
- [x] 2.3 应用详情为手动来源应用提供来源入口（定位、可编辑、不可移除）；Admin 测试覆盖入口与限制。
- [x] 2.4 「应用部署」更名为「应用管理」（中英文菜单、标题、说明和页面 metadata），路由与权限不变；Admin 测试覆盖中英文文案。
- [x] 2.5 更新 `docs/DEPLOY_APPLICATION_GUIDE.md`、`docs/DEPLOY_DELIVERY.md`、`zh-CN/README.md` 的入口和名称；`pnpm check:docs` 通过。

## 3. 注册时的接入引导

- [x] 3.1 仓库页支持 `returnTo`（只接受站内路径），连接或绑定就绪后显示「返回注册」；Admin 测试覆盖站外地址被忽略。
- [x] 3.2 注册页无可选连接或绑定时显示引导块，非敏感字段写入 `sessionStorage` 草稿并在返回时恢复，仓库与分支需重选，接入完成前不创建应用；Admin 测试覆盖草稿恢复和无草稿时的提示。

## 4. 部署前核对

- [x] 4.1 `previewFromRepository()` 返回 `manifestDigest`；Core 测试覆盖预览摘要与随后注册得到的摘要一致。
- [x] 4.2 部署对话框对托管仓库应用显示分支最新提交与当前运行提交，声明变化时显示待同步摘要；手动来源应用不显示；Admin 测试覆盖三种呈现。
- [x] 4.3 确认后先同步再部署并分别展示结果，同步成功而部署未提交时可重新提交，取消不同步；Admin 测试覆盖成功、部署被拒绝和取消三条路径。
- [x] 4.4 更新 `docs/DEPLOY_APPLICATION_GUIDE.md`「发布与查看结果」为部署前核对流程；`pnpm check:docs` 通过。

## 5. 应用显示名称与部署目标改名（Core）

- [x] 5.1 新增迁移 `1798200000000-ApplicationDisplayNameOverride.ts`和 `application-display-name-override.migration.spec.ts`（加列迁移沿用 `1798000000000` 的先例，不新增 schema 快照），`DeployableAppEntity` 增加可空的 `displayNameOverride`；该 migration 测试在空库和既有完整 schema 上都通过。
- [x] 5.2 新增 `PATCH apps/:id/display-name`（部署写权限、复用 `displayName` 校验、写审计），新增 `effectiveDisplayName()` 供列表、健康视图和 MCP 摘要统一使用并返回 `displayNameSource`；Core 测试覆盖优先级、同步不覆盖、非法值拒绝和 MCP 摘要。
- [x] 5.3 新增 `PATCH targets/:id` 改名（名称校验、唯一性、事务内更新流程选项快照、在途命令拒绝）；Core 测试覆盖流程归属目标改名后仍可 probe 和 enable、重名被拒绝、忙碌被拒绝。

## 6. 后台改名入口

- [x] 6.1 应用详情增加显示名称编辑（标明来源、可恢复跟随声明），部署目标详情增加改名；Admin 测试覆盖提交、来源标识和恢复，`pnpm --filter @mosaic-base/admin typecheck` 通过。
- [x] 6.2 在 `docs/DEPLOY_MANIFEST.md` 和使用说明中补充显示名称覆盖和目标改名规则；`pnpm check:docs` 通过。

## 7. 文档对齐与集成检查

- [x] 7.1 修正 `docs/DEPLOY_DELIVERY.md` 的验收状态和 2026-12-09 清理描述，把使用指南「本地体验」改为可复现步骤，更正 `managed-repository-access` 的 Purpose；`pnpm check:docs` 通过。
- [x] 7.2 运行 `pnpm check:docs`、`openspec validate --specs --strict`、`git diff --check`、Admin 全部测试与 typecheck、Core 相关套件和生产构建，并在 `verification.md` 记录实际结果。
- [x] 7.3 按备份、校验和源快照、失败自动回滚的流程发布到 Morphix dev，验证仓库页管理操作、注册引导、来源入口、两种改名和部署前核对，复查 `/marketing`、`/blog` 和部署 13，并把结果写入 `verification.md`。

## Workflow follow-up

- 用户确认 dev 验收后归档变更并同步主规范。
- 在 Mosaic Base ledger 更新对应任务的进度和证据引用。
