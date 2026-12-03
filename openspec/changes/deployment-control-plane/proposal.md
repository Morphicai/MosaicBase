# Proposal

本文定义 MVP 目标；已实现、已经实测和仍待验收的范围见 [任务清单](tasks.md) 与 [验收记录](verification.md)。

## Why

Mosaic Base 是通用业务基座,用户的应用最终要跑起来才有价值——部署能力无法回避,但自建 PaaS 既不可能也不值得。方案(部署控制面 v7,经三路独立评审修订)已定稿:Mosaic 做**部署控制面**,以成熟开源/托管 PaaS 为供应商执行部署,Mosaic 负责编排、治理与「部署完成即业务能力就绪」的接线,形成「代码 → 部署 → 业务」三环闭环。本变更落地其 MVP。

## What Changes

- **供应商抽象**:Driver(供应商类型)× Target(具体实例)两层模型;供应商责任契约(MUST 7 条/SHOULD 4 条/NEVER 3 条)+ 一致性测试套件 + 内置 fake driver;`coolify-api` 单 Driver 首发(内置 sidecar 半自动接线 + 外部实例同 Driver 双 Target)。
- **领域模型**:CodeSource / DeployTarget / DeployableApp / Deployment;状态为带时间戳的轮询投影(失联降级「最后已知状态」、超时转 unknown、stopped≠failed 语义)。
- **mosaic.app.yaml**:仓内部署契约(域名按环境声明、env 四态、volumes；`services` MVP 校验 maxItems:1)。域名变更由部署控制面审批，应用入口和授权由运行时声明审批。
- **代码源接入**:GitHub App(Manifest 两段流程:创建+安装)/ GitLab(OAuth 主路径,Access Token 限自建与付费档,PAT 兜底)/ 内置 Gitea(可选 compose profile,Forgejo 可换)/ 通用兜底(公开 URL、任意宿主 Deploy Key);供应商拉代码统一走 Mosaic 下发的 Deploy Key。
- **部署编排**:每次手动触发有独立记录，按供应商部署 ID 查询构建和失败摘要；当次构建成功且应用健康后，按当次 manifest 快照回写服务目录并进入审批。
- **治理**:集成闸 fail-closed(粒度应用×环境、按声明 diff 触发、挂起态规则:grant 增=未批不生效旧保持,grant 减=随部署拆线+显式确认;volumes 删减强制确认);部署能力码 `deploy:{env}:{app}`;域名注册时全实例唯一性预检,未批准的域名变更不下发供应商(部署即暴露,集成闸守平台能力)。
- **交付工作区**:发布来源、部署目标、应用部署按依赖排列；应用环境聚合发布历史、目标、最近验证版本和 Mosaic 接入，各自展示状态。发布来源复用已有代码源存储，部署确认校验注册快照。
- **健康总览**:后台聚合目标和应用状态，失联、超时和恢复可查；保留供应商失联和投影超时事件接口，通知通道独立治理。应用级运行告警归供应商。
- **不做(二期或永不做)**:push 自动部署(二期第一项)、Dokploy Driver(二期首个,泛化首考)、CLI、commit status 回写、独立开发者工作区、预览环境、Render/Fly.io、供应链扫描、审计导出报告;附属数据服务与密钥运行时拉取注入永不做。部署员在现有后台使用应用/环境权限。

## Capabilities

### New Capabilities

- `deploy-supplier-contract`: 供应商 Driver 抽象、责任契约与一致性测试套件(含 fake driver)。
- `deploy-target-management`: DeployTarget 生命周期(接入握手、能力快照、token 轮换、停用/移除、健康巡检)。
- `app-deploy-manifest`: `mosaic.app.yaml` 规范、解析校验与声明 diff。
- `code-source-integration`: 代码源接入(GitHub App / GitLab / 内置 forge / 通用兜底)、Deploy Key 下发与 webhook 入站。
- `deployment-orchestration`: 部署触发与状态投影、失败摘要、服务目录回写与集成闸、部署权限码、健康总览与告警。

### Modified Capabilities

- `permission-codes`: 新增部署触发码形态 `deploy:{env}:{app}`(动态具体码,env/app 须为已登记的环境与应用;`deploy` 命名空间归属平台)。
- 运行时服务接入和授权见 [应用声明规格](../../specs/subapp-manifest/spec.md)。

## Impact

- **代码**:`packages/core` 新增部署控制面模块(实体、迁移、Driver 层、编排、管理 API);`packages/mosaic-admin` 新增 Target/应用/部署/健康总览页面。Coolify 使用独立可选 Compose，Gitea 使用 CMS Compose 的可选 `forge` profile。
- **数据库**:新增部署域若干表(TypeORM 迁移)。
- **权限**:新增 `deploy:{env}:{app}` 与集成审批能力码。
- **外部依赖**:Coolify（首发，开发验证用 sidecar 带 SSH 构建目标；API token 需在面板创建）、可选 Gitea 镜像、GitHub/GitLab 应用凭据（后续接入经 secrets-management）。
- **依赖变更**:`secrets-management`(env `kind: ref` 注入依赖其解析 SPI,须先行)。
- **文档**:mosaic.app.yaml 规范、外包仓库交付文档(含「甲方设施」前提)、平台自备份约定、安全文档(凭据权限说明)。
