# 技术设计

## Context

现有 Admin 的注册表单接收 `codeSourceId` 和手动导入的 YAML。Core 已能按登录人和授权组织校验托管仓库，通过统一的 Gitea/GitLab 接口列出分支及其 SHA，并从指定提交读取根目录的 `mosaic.app.yaml`。部署编排已经通过来源找到仓库，并按目标取得 Deploy Key。改动集中在注册流程与来源的生命周期。见[提案](proposal.md)和[行为规格](specs/managed-repository-access/spec.md)。

## Goals / Non-Goals

- 同一个托管仓库可以供多个应用使用；仓库、应用、目标可分别准备。注册成功后可以立即进入发布界面，也可以稍后再发布。
- 复用现有声明解析、域名冲突检查、仓库访问范围、密钥与部署编排。不改供应商构建协议、运行时声明、服务目录或接入审批。
- 本期不增加提交固定部署、自定义声明路径、自动发布或每次发布自动同步声明。需要改变已有应用的部署配置时，继续使用显式的声明更新流程。

## Decisions

### 1. 发布来源保留在后台，由仓库身份去重

复用 `CodeSource` 可以让编排继续通过同一模型处理托管仓库、直接 Git 地址和镜像，无需给应用再加一套平行的仓库引用。见[当前模型与流程对照图](../../../diagram/deployment-data-model/deployment-data-model.light.svg)。目标数据关系如下：

| 关系 | 数量 | 保存什么 |
| --- | --- | --- |
| 代码平台连接 → 托管仓库 | 一对多 | 仓库以「供应商实例 + 远端仓库 ID」识别；重命名不产生新仓库 |
| 托管仓库 → 发布来源 | 一对零或一 | `managed_repository_id` 标识托管来源，添加唯一约束；普通 Git 和镜像保持空值并各自独立 |
| 发布来源 → 部署应用 | 一对多 | 应用引用 `code_source_id`，持有自己的名称、分支、声明快照及按环境的配置 |
| 仓库 × 部署目标 → 拉取授权 | 每对零或一 | 只读 Deploy Key 的授权及版本；与应用数量无关 |
| 应用 × 环境 × 目标 → 部署记录 | 每次发布一条 | 保存声明快照、发布结果和供应商回报的实际提交 SHA |

`CodeSource` 的内部名称由系统生成，沿用全局名称唯一约束；名称冲突时另取内部名，只按 `managed_repository_id` 查找和复用。首次成功注册才建来源。托管来源依然可在应用和仓库详情查看；仓库详情移除手动创建来源的操作，发布来源页用于维护手动登记的来源。应用详情进入部署时，展示仓库和分支供核对。

### 2. 先预览，确认时由 Core 重新读取

Admin 在应用部署页提供两个入口：默认「托管仓库」，以及「已登记来源」供直接 Git 和镜像使用。已有目标与否不影响注册。托管入口只展示当前用户有权操作的已绑定、已启用、未归档仓库；列表状态只能辅助选择，是否可注册由 Core 根据远端状态再判断。优先选仓库默认分支，用户可以改选。切换仓库或分支后清空旧预览，忽略过期请求响应。

| 接口（均相对 `/system/deploy`） | 输入 | 行为 |
| --- | --- | --- |
| `POST /apps/from-repository/preview` | `{ repositoryId, branch }` | 校验部署写权限和仓库范围；解析该分支的当前提交，按完整 SHA 读取声明；返回 `commitSha`、应用名、配置摘要及字段错误，无写入 |
| `POST /apps/from-repository` | `{ repositoryId, branch, expectedCommitSha }` | 重新校验权限和仓库状态；重新解析分支头；不同则返回 `409` 并要求刷新预览；相同则由 Core 读取该提交的文件、校验并注册 |
| `POST /apps` | 原 `{ codeSourceId, manifestYaml, … }` | 保留非托管来源的上传、粘贴和预览流程；若传入托管来源，提示改用仓库注册接口 |

读文件复用 Provider 根据完整 SHA 的读取能力。分支依据仓库的实际分支解析，不能把任意 tag、SHA、URL 或客户端上传内容当作这条路径的输入。私有托管仓声明沿用 `source.type: git-deploykey`，地址如显式填写，必须匹配所选仓库。声明未填分支时，在应用的规范化快照中补上所选分支；显式声明与所选分支不一致时，定位到对应字段并要求修正或改选，不静默覆盖。保留应用名与域名冲突校验。空仓库、缺文件、分支不存在和供应商暂时不可用分别提示如何恢复。

### 3. 确认注册只写两个本地对象

```text
confirm(actor, repositoryId, branch, expectedCommitSha):
  requireDeployWrite(actor)
  repository, head = resolveAuthorizedBranch(actor, repositoryId, branch)
  require(head == expectedCommitSha, PREVIEW_STALE)
  manifest = validateAndNormalize(readRootManifest(repository, head), repository, branch)

  transaction:
    recheckLocalRepositoryAndConnection(actor, repository)
    checkAppNameAndDomainConflicts(manifest)
    source = getOrCreateManagedSource(repository.id)
    app = insertApp(source.id, manifest)

  return app
```

供应商调用在数据库事务外；提交前在事务内再检查本地绑定、连接启用和操作员范围。同一仓库的注册、解绑和拉取授权保留共用仓库行锁。托管注册、手动注册和声明更新使用同一可串行化检查校验域名。数据库唯一约束兜住来源并发创建；应用名冲突回滚本次写入。应用删除仍遵守现有接入与活跃部署保护；删除最后一个应用后可复用来源。无应用引用或未撤销授权时，仓库解绑会清理内部来源；不允许单独删除托管来源。

### 4. 发布沿用应用配置与目标授权

在应用详情选择环境和目标后，继续走现有发布 API。Key 已登记即可首次发布，供应商构建成功并报告提交后才显示已验证。目标未授权时，有仓库管理权限的用户可为当前目标授权，只有部署权限的人可看到阻塞原因。注册不会自动发 Key 或触发构建。后台预览与确认沿用 Admin 同源转发，明确路由和出入参。

预览 SHA 证明本次确认看到的是哪份声明。供应商当前仍按分支拉取，因此发布期间分支可能前进。部署记录继续使用供应商回报的实际 SHA；未回报则不填。发布时使用 Mosaic 保存的声明快照。托管应用更新声明时，省略分支会保留注册时的分支，显式指定其他分支会被拒绝。

## Risks / Trade-offs

- 私有仓在两次读取之间可能更新或失去访问权限：用完整 SHA 读取，并在确认时重新校验；发生变化时保留编辑流程，让用户刷新预览。
- 同仓多应用配置仍须满足各自的应用名和域名约束。共用来源和目标授权不代表应用彼此可访问。
- 直接使用旧托管来源创建或注册 API 的调用方需要切换。手动 Git 地址和镜像调用不变。

## Migration Plan

1. 迁移添加 `managed_repository_id` 唯一索引并移除原非唯一索引。本期以空库初始化验收，不做历史数据合并。含重复托管来源的数据库须重新初始化，迁移不会自行删除应用、仓库或数据。
2. 同版本切换 Core、Admin 和验收脚本；不让旧版写入端和新约束同时运行。
3. 先通过 API 验证注册、同仓复用和目标授权，再在 Admin 走一遍托管仓库直接注册到首次发布，以及已有应用重部署。[交付指南](../../../docs/DEPLOY_DELIVERY.md)随入口变更更新，供应商复验结果纳入验收记录。
