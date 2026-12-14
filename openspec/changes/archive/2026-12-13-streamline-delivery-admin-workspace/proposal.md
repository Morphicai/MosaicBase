# Proposal

## Why

交付后台把一次上线拆散在「仓库」「发布来源」「应用部署」三个页面，用户需要自己判断先去哪里、哪些步骤可以复用。页面职责需要与真实交付过程对齐：仓库页管理代码接入，应用页管理从代码到上线的应用。同时，应用和部署目标创建后能改什么并不清楚，部分文档已与现状相反。

## What Changes

- 仓库页把「仓库连接」和「托管仓库」保持为两个独立区域（现为上下两张卡片），各自补齐查看、新增、修改和移除；是否改为 Tab 由 design 决定。
  - 仓库连接：GitHub App、GitLab、Gitea 连接的新建、状态查看、授权范围与操作员修改、凭据更新或重新授权、探测、停用与恢复。归档目前只适用于 GitHub App 连接，Gitea 和 GitLab 连接的归档另提变更。
  - 托管仓库：已绑定仓库的绑定、在授权范围内新建私有空仓库、刷新、描述编辑、应用引用查看、只读拉取授权管理、解除绑定，以及从这里注册应用。这里的拉取授权与部署对话框中的授权是同一批记录。
- 「应用部署」更名为「应用管理」，覆盖菜单、页面标题、文案和文档；「部署」保留为应用环境内的操作名称，路由不变。
- 「发布来源」退出主导航。手动 Git 地址与镜像来源在两处管理：注册应用的手动模式提供来源选择器和「管理已有来源」入口，应用详情提供其来源的管理入口。仍被应用引用的来源不能移除。
- 首次交付在同一应用内连续完成：选择代码并预览声明，确认提交、环境、目标、域名、配置和拉取授权后明确触发部署，再查看发布健康、待审批项和已批准的 Portal 地址。缺连接或绑定时，注册界面引导完成接入，回到注册后恢复已填内容；GitHub 接入需要跳转到 GitHub，恢复依赖回跳。
- 日常更新：托管仓库应用在「部署」界面显示分支最新提交与当前运行提交的差异。声明有变化时，用户确认后先同步声明再提交部署，取消则不改动已保存的声明；同步成功而部署未提交时分别显示两个结果。手动来源应用不显示提交差异。
- 应用的可修改信息以稳定标识为边界：`name` 创建后不可修改；显示名称可在应用管理中直接修改，作为覆盖值优先于声明的 `displayName`，可恢复跟随声明。覆盖只影响 Mosaic 后台的部署视图和 MCP 应用摘要，不改变运行声明和 Portal 展示。部署声明经同步更新，各环境的配置与秘密按环境修改。
- 部署目标的可修改信息：名称可修改并保持唯一，改名后接入流程对该目标的重新探活和启用仍然可用。驱动、API 地址、项目和服务器属于目标身份，不原地修改，需要更换时新建目标；凭据继续通过轮换更新。
- 文档对齐：本变更涉及的入口、名称和流程在同一变更内更新，并修正已核实与现状不符的内容。
  - `docs/DEPLOY_DELIVERY.md`：把 Gitea、GitLab 的私有仓发布写为已验证，与当前验收状态不符；仍描述 2026-12-09 的清理未完成、令牌缺少 `delete`、组织策略恢复为 Disabled，均与现状相反。
  - `docs/DEPLOY_APPLICATION_GUIDE.md`：「本地体验」一节保留了某次预览的本机地址、样例应用和对进行中变更验证文件的引用，属于迭代记录，改为可复现的本地步骤或移除。
  - `docs/DEPLOY_APPLICATION_GUIDE.md`、`docs/DEPLOY_DELIVERY.md`、`zh-CN/README.md` 中的「应用部署」「发布来源」入口和标题随本变更更新。
  - `managed-repository-access` 的 Purpose 仍只写 Gitea 和 GitLab，实现时一并更正。
- **BREAKING**（界面）：主导航移除「发布来源」，原页面地址改为进入注册流程的手动来源模式。

不改变权限模型、部署供应商行为和 Portal 审批规则；注册仍不自动触发部署；不启用 push-to-deploy；不改变 MCP 工具面（见 `manage-repository-connections-via-mcp`）。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `managed-repository-access`: 仓库连接与托管仓库保持为两个独立区域，并明确各自的查看、新增、修改和移除操作。
- `deployment-admin-workspace`: 应用部署更名为应用管理；手动发布来源并入注册流程和应用详情；首次交付与日常更新在同一应用内完成；应用显示名称可在后台修改；应用与部署目标明确可修改信息。

## Impact

- Admin：`packages/mosaic-admin/src/components/{repositories-manager,deployments-manager,deploy-targets-manager,workspace-shell}.tsx`，`src/app/(workspace)/{repositories,deployments,deploy-sources,deploy-targets}/page.tsx`，`src/lib/messages/{zh-CN,en-US}.json`，`src/lib/{repository-management,deploy-management}.ts` 及对应测试。
- Core：显示名称覆盖需要在应用实体上新增可空字段及迁移。目标改名入口需同步接入流程记录的名称，因为流程归属的目标按名称比对。部署前版本差异和「同步后部署」如需新的只读接口或组合，在 `deploy.controller.ts` 与 `AppRegistrationService.syncManifest()` 上扩展，不新增兼容分支。MCP 应用摘要读取同一生效显示名称。
- 文档与规范：`docs/DEPLOY_APPLICATION_GUIDE.md`、`docs/DEPLOY_DELIVERY.md`、`README.md`、`zh-CN/README.md`、`docs/SDK.md` 中涉及应用显示名称的描述，以及上述两个主规范。指南不再保留迭代记录，也不以进行中变更的验证文件作为现状证据。
- 不依赖进行中的 MCP 变更，可独立发布到 Morphix dev。
