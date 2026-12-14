# Design

## Context

当前变更依赖 `add-repository-provider-onboarding-mcp` 中的 GitHub 仓库接入和 Target 复用。`ManagedRepositoriesService.releaseManifest` 可按确认 SHA 读取已绑定分支。`AppRegistrationService.syncManifest` 已供 Admin 使用，并检查来源、名称、域名和快照并发。`setEnvOverrides` 的既有读取后写入逻辑缺少并发保护。`DeploymentOrchestrationService` 已有命令幂等、应用环境锁和供应商投影。Coolify 回执可提供构建提交，应用级 running 状态只描述实例。Core 的应用发现可用部署身份校验运行时声明并保留旧路由。

## Goals / Non-Goals

- 复用既有仓库、发布、应用秘密和服务目录领域服务，集中保护 v2 运行时来源。以一个真实应用的版本和业务结果建立交付证据。
- 功能范围覆盖同一个已注册应用和现有 Target。预建应用导入、原生 GitHub App clone、自动触发、自动审批、Target 令牌运维、GitLab/Gitea 真机验收及通用回滚归入各自的工作。

## Decisions

### 在应用快照上同步来自明确提交的声明

从应用读取受管来源及原分支，调用已有仓库服务核验权限并读取指定提交，产生经相同规范化规则计算的目标 digest。Admin 和 MCP 共用已验证声明的校验、授权和持久化路径。应用行锁内校验当前用户有更新前后所有声明环境的部署权限，比较调用方提供的更新前 digest 和当前快照，清理已移除环境与不再是 `kind=value` 的覆盖。当前已经是同一目标且远端仍能核验时可返回原结果。远端 I/O 放在应用事务外，锁内复核先前观察的本地状态。同步不缓存分支头为未来发布证明，每次新受管发布重新检查确认提交及 digest。

### 沿用 Coolify 分支应用，用构建回执核验预期 SHA

`deploy_trigger_deployment` 的输入 schema 接受可选完整 `expectedCommitSha`，仅新受管 Git MCP 尝试强制提供。保留非受管应用和既有 Admin 入口的来源契约。现有命令优先按当前权限、发起人及旧指纹规则恢复，包含既有 `confirmVolumesRemoved`；新命令将预期 SHA 写入发布与指纹。按三个步骤核验交付。

1. 触发供应商前核对原绑定分支头和对应提交处规范化出的 digest。
2. Coolify 受理时记录 Target、supplierAppId、supplierDeploymentRef 的关联，并用供应商回执验证该关联下的完整构建 SHA。受理回执未绑定应用且无法以只读查询确认关系时，报告未确认。SHA 不符记录 `DEPLOYMENT_SOURCE_REVISION_MISMATCH`。缺少、截断或无法关联的 SHA 不能确认。以上结果均不推进新集成、路由和健康基线。
3. SHA 校验通过后，既有健康检测允许推进部署健康和发现状态。当前运行版本另用新鲜的运行时身份确认，身份须能关联同一 Target 和该已核实构建。运行时声明可以作为验证输入，获批的路径本身不代表已验证身份。

来自不可辨识受理窗口的尝试保持 unknown，原命令最多发出一轮供应商 ensure/deploy。分支竞争可能已使供应商启动不同版本，保留的 Portal 路由也可能仍指向该实例。平台报告观察到的版本或未知，操作者通过修复重发恢复。

### 用 Git 源快照和环境配置版本定义发布输入

新增独立的 `deploy_get_environment_configuration` 和 `deploy_update_environment_configuration`。配置版本按环境从确定性非秘密覆盖快照生成，更新携带 `manifestDigest` 及 `expectedConfigRevision`。将现有 Admin 写入迁入同一应用锁与合并校验路径，保留现有 Admin 交互。只读取并返回当前声明的非秘密键及其有效值和来源。部署预留时核验取用的同环境非秘密配置和直接登记秘密版本，然后用该已取用快照交付。Secret Ref 按现有平台 Secret 消费规则解析。Coolify 的 bulk 更新只会 upsert，此轮在发现应移除的已下发受管键时拒绝复用该部署输入。优先比较以前发送的键名，历史只知道声明时保守使用其适用键集合。保持既有 OAuth scope，并更新 Consent 说明、本地权限校验和审计白名单。

### 复用受保护浏览器表单与应用秘密存储

提供 `deploy_start_application_secret_enrollment` 和 `deploy_get_application_secret_enrollment`，分别要求部署写和读 scope、同名实时 RBAC 及应用环境部署权限。浏览器 GET、POST 以当前同一发起人和当前写权限授权。复用 Origin、CSRF、CSP、无缓存和安全跳转。票据绑定应用、环境、键、发起人、声明 digest 和发起时的当前值版本。按应用行锁、登记行锁顺序重新核对版本、身份及声明，一次事务完成票据消费、加密写入和完成回执。浏览器提交冲突可重新发起登记。现有 Admin 直写与发布解析和 MCP 登记共用领域校验与 Secret 位置，避免直接写入绕过前置版本。

新的直接登记引用使用专用命名空间及 `appId` 和精确键名的有界确定性编码，环境仍使用平台 Secret 版本维度。迁移只接收能够由旧引用和已有元数据唯一证明完全匹配的记录。碰撞或来源无法证明的历史值保持原加密记录，运行时读取新位置并提示重新填写。已有 Target、Provider 登记不复用应用权限。

### 通过独立证据说明部署、当前运行与 Portal 路由

扩展 `deploy_get_application_status`。为 `(appId, envName)` 保留稳定的目录服务 ID，并验证候选、批准和运行发布记录均指向同一应用和环境。既有服务仅在可由原登记、部署和环境绑定证明唯一归属时采用，保留已有路由和服务 key。全新服务用无歧义标识。历史批准来源无法证实时保持空值，后续审批在事务中保存已批准发布 ID。当前候选达到与已批准相同的指纹和来源地址时，可沿用批准，仍独立展示该批准的来源。

运行归属优先使用最近成功的受保护运行时身份验证，或能够同等核实当前版本的供应商证据。沿用发现任务的 60 秒观测节奏，成功证据最多保留两个观测周期为新鲜。后续同组合发布开始、启动停止或重启受理、Target 停用或供应商证据失效时，旧证据降为 stale，直至新观测验证。最新尝试失败后，旧版仍可通过新鲜身份复验确认；旧路径本身保持目录状态。按环境过滤权限和域名，投影 waiting、failed、pending、active、stopped 或 unknown。共享路由保留环境作用域，`targetId` 过滤不会把共享路径归到另一个 Target。只读工具不触发审批、远端写入或重新部署。

### 采用可重复的业务验收

用隔离业务样例提供外部可观察的版本标记和一项有明确结果的业务操作，例如创建并读取一条测试记录。先用现有 Admin 同步、MCP 触发走过同应用的新 digest 发布。选择 Coolify 支持更新的部署字段，例如新增非秘密环境值的声明，沿用原容器构建设置和 URL。随后用新 MCP 路径复验配置生效、缺密钥、安全登记、响应丢失对账、构建失败及修复重发，以及只读路由状态与 Admin 和 HTTP 的一致性。

## Risks / Trade-offs

- Coolify 对已有应用的构建设置变更继续按现有能力校验，验收样例使用可更新字段。新 digest 不包含供应商对任意字段的更新承诺。
- 本版本以完整 SHA 回执核验分支部署。分支竞争仍可能导致供应商运行了其他版本，验收要求能安全识别差异并修复重发。
- 配置返回值会进入获授权 Agent。该通道只允许声明为 `value` 的配置。秘密必须声明为 `secret` 或引用，由相应管理边界处理。
- 环境级路由在多个 Target 间可能共享；状态回读若无法证明与某个 Target 关联，应标示作用域及未知状态。

## Migration Plan

先核对并同步 `add-repository-provider-onboarding-mcp` 的主 specs，再同步本变更的合并后约束。两个 change 的真实验收状态独立保留。发布持久化、应用密钥命名、目录归属和登记记录使用项目现有 TypeORM 迁移。历史发布的 `expectedCommitSha` 保持空值，旧命令沿用完整原指纹。不能证明归属的密钥与路由历史保持原状，分别标为需重新登记或来源未知。先验证 SQLite 和适用 PostgreSQL 的迁移及行锁，再验证 Core/Admin 构建和隔离环境。实际外部部署按授权范围操作并使用现有数据库备份与回退流程。
