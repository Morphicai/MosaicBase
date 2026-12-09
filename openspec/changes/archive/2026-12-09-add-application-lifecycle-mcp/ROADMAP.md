# 应用生命周期 MCP 与统一使用验收路线图

本文记录 2026-12-09 确认的执行顺序和完成边界。规范契约以同目录的
[proposal](proposal.md)、[design](design.md)、[specs](specs/application-lifecycle-mcp/spec.md)
和 [tasks](tasks.md) 为准；本文是执行入口，不替代任务复选框、实现代码或验收证据。

## 0. 已确定的基础与原则

- GitHub Provider 已完成真实组织私有仓、GitHub App、只读 Deploy Key、Coolify 手动部署、实际 SHA、健康状态和外部资源清理闭环。
- 本地开发基线为干净 commit `495c6150cb02cc70c8bbf9304e90df8305a9d6bb`。旧 GitHub Provider、进度账和发布候选工作区已备份、核对并收口；新实现只在独立功能工作区进行。
- 当前先完成代码闭环，不等待真实外部验收。构建后把 Morphix dev、宣传页、博客和权限场景放到同一个实际使用环节验收。
- 空卷 Setup、内容/媒体/权限、保留卷重建、独立 Next.js 消费、PVR、完整 A-01–A-12 和正式 Public Build 继续后置，不在每个功能任务中重复执行。
- 本地测试、fake driver、构建产物和文档只能说明各自覆盖的范围，不能写成真实 dev、GitHub、Coolify 或公开站点验收通过。
- 保留现有用户改动和既有体验站数据；不替换首页，不为了让检查通过而重置环境或补勾证据不足的项目。

## 1. 第一阶段：应用生命周期 MCP 代码闭环

### 1.1 规范与工具范围

完成 `add-application-lifecycle-mcp` 的 21 项代码任务。首版提供 14 个 `deploy_*` 工具：

| 类别 | 工具能力 |
| --- | --- |
| 仓库与目标 | 列出仓库、分支和部署目标，预览应用声明 |
| 应用与授权 | 注册应用、列出应用、建立仓库×目标授权 |
| 部署与状态 | 触发部署、列出/读取部署、查询应用状态 |
| 运行控制 | 启动、停止、重启既有应用实例 |

首版不提供删除、解绑、撤销、Target/连接创建或轮换、集成审批、秘密写入、日志读取、任意 Coolify 代理、push-to-deploy、GitLab 扩张或回滚。

### 1.2 权限与安全边界

- 在统一 `/mcp` Streamable HTTP transport 和 Registry 中实现，不建立平行部署 API 或存储。
- 新增 `platform:deploy:read` 和 `platform:deploy:write` OAuth scopes；write 不隐含 read，旧 token 不自动扩权。
- OAuth scope 与实时业务权限分别检查。部署和启停还必须具有当前 `deploy:{env}:{app}` 权限。
- 仓库调用继续执行 operator/namespace 裁剪；目标调用继续执行仓库×目标授权和 Target 状态检查。
- 复用部署编排、集成闸、服务目录和 OperationLog，不通过 MCP 绕过应用权限或公开入口审批。
- 每个工具使用白名单 DTO 和稳定错误；原始 YAML、环境值、credentialRef、driverConfig、密钥、token、供应商原始响应和失败日志正文不得进入结果或 MCP 审计。
- commandId 与 fingerprint 用于持久化幂等恢复；部署异步执行，客户端按 commandId/deploymentId 查询，不盲目重试。
- 启动和重启使用供应商对应能力，不变成 redeploy；运行控制不新建部署、不批准集成、不改变服务目录授权。

### 1.3 当前代码完成判据

- OAuth、Registry、MCP 适配器、部署幂等、状态查询、Driver 和运行控制实现完成；
- 针对性单元/集成测试覆盖匿名、scope 不足、实时撤权、越权仓库/目标、无效声明、秘密 canary、命令恢复、异步状态和运行控制；
- 现有 CMS/OAuth transport 场景保持通过；
- Core 生产源码类型检查（`tsc --noEmit -p tsconfig.build.json`）和生产构建通过；完整 `tsconfig.json` 的已证实存量依赖问题单独列出，不宣称全量 typecheck 通过；
- `docs/SDK.md`、部署指南和后续验收入口与实际契约一致；
- 文档、OpenSpec、权限基线及 Git diff 检查通过；
- tasks 中只有实际实现和验证的项目被勾选，最终 diff 与三份 delta spec 一致。

第一阶段不执行或宣称真实 dev、GitHub 私有仓宣传页、Coolify 启停和博客公开访问已验收。

## 2. 第二阶段：构建最新 Mosaic 版本

第一阶段评审通过后：

1. 审核完整 diff 和敏感信息，创建本地实现 commit 并合入本地 `main`；
2. 从同一 commit 构建 Core/Admin 及相关镜像，记录 commit、镜像 ID 和 digest；
3. 执行必要的启动、迁移和健康检查，排除明显构建或生产装配问题；
4. 将构建结果作为后续 dev 使用验收的唯一候选，不复用旧镜像或 `latest` 冒充；
5. push、镜像推送、tag、Release 或其他外部写入按实际部署清单单独确认。

该阶段只证明同候选构建及基础运行正常，不替代完整空卷安装或 Public Build。

## 3. 第三阶段：构建后的统一实际使用验收

### 3.1 Morphix dev 部署

- 备份 dev 配置和必要数据，部署同一候选并验证迁移与健康状态；
- 确认 Core/Portal/Admin、OAuth metadata 和 `/mcp` 可用；
- 检查现有首页、内容、权限和应用没有回退；
- 不重置既有体验站，不把 dev 部署描述为正式发布。

### 3.2 MCP + GitHub Provider 宣传页

- 在 GitHub 私有仓准备 Mosaic 自有宣传页，使用隔离应用、环境和非首页路径；
- 通过真实 Mosaic OAuth + MCP 完成仓库发现、声明预览、应用注册、目标授权、部署触发和状态查询；
- 验证实际部署 commit、健康响应和页面内容，确认现有首页及路由未被替换；
- 在专用测试应用上验证启动、停止、重启和状态回读；
- 验证无权限用户不能读取或操作资源，并检查审计 requestId 和秘密脱敏；
- 记录 fixture 残留及后续清理，不借验收加入未批准的删除能力。

### 3.3 dev 博客内容管理与公开浏览

- 开启 dev 的博客内容管理应用；
- 通过现有 CMS MCP 创建分类、草稿、修订并发布文章；
- 从匿名公开入口验证博客列表、详情和语言行为；
- 验证草稿不公开、无权限用户不能修改或发布；
- 保留现有首页和其他站点内容，宣传页与博客结果分别记录。

第三阶段全部通过后，才能声明 MCP + GitHub Provider + dev 站点的实际业务闭环完成。

## 4. 第四阶段：最终统一发布验收

在前述业务闭环完成后，再统一执行：

- 空卷启动和 Setup；
- 登录、内容、媒体及权限；
- 保留卷重建；
- 独立 Next.js 消费者安装、生产构建和真实内容读取；
- 生成并审核 `verification.json`；
- PVR、适用的 A-01–A-12、官方只读演示；
- 正式 push、tag、GHCR、GitHub Release 和公开入口安装复验。

上述项目保持延后，不回填为当前代码任务证据，也不阻塞第一阶段实现。

## 5. 当前恢复入口

1. 从 [tasks.md](tasks.md) 和 `openspec instructions apply --change add-application-lifecycle-mcp --json` 读取实际进度；
2. 保留工作区中已写入但尚未完成验证的实现，不重复或覆盖；
3. 按任务组继续实现，每完成一项立即更新对应复选框并重新读取 apply 状态；
4. 完成第一阶段后审核并构建，再进入第三阶段统一使用验收；
5. 全过程遵循[文档治理](../../../docs/DOCUMENTATION.md)和[发布指南](../../../docs/RELEASING.md)，完成后同步规范并归档，不在指南中累积过程日志。
