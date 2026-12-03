# Design

本文描述目标设计与取舍。当前验收范围见 [任务清单](tasks.md)，部署与集成的具体差异见 [验收记录](verification.md)。

## Context

完整方案与取舍见《部署控制面方案 v7》(2026-11-05,经技术核实/流程走查/精简性三路评审修订)。本文只固化实现层决策。已核实的外部事实(评审①,源码级):Coolify REST v1 端点齐全(应用 CRUD/部署/日志/env/storages/private-deploy-key),但为 4 容器栈+强制宿主机 root SSH,API token 仅 UI 可建;Dokploy tRPC over HTTP,失败摘要走未承诺内部端点;GitHub App Manifest 为「创建→安装」两段流程,Deploy Key 需 Administration:write;gitlab.com 免费档 Project/Group Access Token 均需 Premium;两家首发供应商均无 sleeping 概念。

## Goals / Non-Goals

**Goals:** MVP 闭环 = 注册应用(manifest 声明)→ 手动触发部署(Coolify)→ 状态投影与失败摘要 → 服务目录回写 → 集成审批 → 网关可路由;代码源四形态全可用;治理语义(fail-closed、diff 触发、挂起态、deploy:{env}:{app})落地。

**Non-Goals:** 见 proposal「不做」清单。抽象层不得出现 Coolify 专有概念(用 fake driver + 一致性套件对冲单实现期的味道泄漏)。

## Decisions

### D1 Driver × Target 两层拆分

Driver 是代码(一种供应商类型),Target 是配置(一个具体实例);内置 sidecar 与外部实例同 Driver 双 Target,管理语义相同。即使首发只有 Coolify 一家也不合并——合并等于把内置形态写成特例。新增 Driver 必须先过一致性测试套件再注册。

### D2 供应商责任契约(14 条)+ 一致性套件

MUST:S1 部署执行(来源+构建+env+域名+卷→运行应用)、S2 来源支持(git-deploykey 或镜像至少一)、S3 状态可读且区分停止/失败(无休眠语义映射为「永不 sleeping」)、S4 token 鉴权、S5 域名产出可查、S6 停止/删除、S18 失败摘要拉取(尾部摘要,非全量日志)。SHOULD:S7 env 注入不回读、S8 健康检查、S9 回滚、S19 持久卷。NEVER:N1 不感知服务目录/网关/权限、N2 不持有平台用户、N3 不做编排决策。契约只做加法;S 编号保留历史序号不连续。一致性套件对 fake driver 与每个真实 Driver 跑同一套用例。

### D3 状态投影而非实时

供应商是状态唯一事实源；Mosaic 保存带时间戳的轮询投影。失联时标 stale 并展示「最后已知状态」，轮询超时转 unknown，恢复后重新读取状态。MVP 巡检有分钟级延迟，详情深链至供应商控制台。

每次触发生成独立部署记录，固定当次 manifest 快照和摘要，以供应商部署 ID 跟踪排队、构建与结果。应用运行健康和构建结果分开：只有该部署 ID 成功且应用健康后才产生可审批版本。后台轮询可恢复进行中的记录；同一应用和环境串行发布，重试刷新不重复派发。失败摘要取自本次构建，保留在该记录。

### D4 统一 Deploy Key 通道

供应商拉私有代码统一走 Mosaic 生成并下发的 Deploy Key(契约 S2 git-deploykey 形态;Coolify private-deploy-key 已核实)。GitHub 安装 token 等代码源凭据不过供应商的手,全部进 secrets-management。

### D5 暴露面治理:部署即暴露,域名即声明

域名由 manifest 按环境声明，注册时做全实例唯一性预检。首次部署使用登记声明的域名；后续新增域名待批，移除的域名在部署时解绑。集成闸守的是平台能力(自省/授权/路由)，供应商负责应用域名和 TLS。备选「入口统一走 Mosaic 网关」否决——违反「执行归供应商」纪律线且改动大。

### D6 集成闸语义

按应用和环境审核供应商域名的新增；删减卷仍需部署前确认。部署权限码 `deploy:{env}:{app}` 复用平台守卫。平台权限和 Gateway 入口由运行时应用声明单独审批，部署控制面不修改已批准的配置。

审批明确提交已健康部署的 ID，服务端对照当次快照和当前待审批版本；较新的部署替换候选后，旧审批必须重新打开确认。新增权限待批时保留原有接线及已批授权，首次接入仍关闭。仅修改授权用途也触发再审批。目标和应用配置仍用管理权限；触发只需应用/环境部署权限（页面读取另需 read），集成决定使用独立审批权限。

### D7 代码源四形态

GitHub App(每实例经 Manifest 流程自建:创建回传凭据进密钥管理,再跳转安装拿 installation;webhook 直达需实例公网可达,私网退化手动);GitLab(gitlab.com 免费档主路径 OAuth,PAT 兜底;Access Token 仅自建/付费档;自建实例配 baseUrl);内置 Gitea(可选 compose profile,headless 初始化;Forgejo 可换,共享 Gitea v1 API,驱动层通吃,hard fork 后选定不换);通用兜底(公开 URL / 任意宿主 Deploy Key)。仓内协作(PR/Issue)深链原生界面,不进 Mosaic。

### D8 编排最小化

MVP 仅手动触发;不编排回滚与预览;构建/日志/监控深链供应商。push 自动部署为二期第一项。forge 已有可选 webhook 配置与独立验签函数，尚未接成生产入站部署链路。

### D9 告警边界

部署健康总览是查询目标和应用状态的入口，巡检、状态查询和恢复均不依赖通知服务。此阶段仅保留供应商失联和投影超时两个结构化事件，供未来 Mosaic 通知能力订阅；部署模块不配置或发送邮件。应用级运行告警仍归部署供应商。

## Risks / Trade-offs

- [Coolify API token 无 headless 通道] → sidecar 接线为「安装器拉起+引导一键建 token」半自动;不采用非官方 DB 注入;安装文档随 Coolify 版本实测维护。
- [供应商 API 快速演进] → 一致性套件逐版本实测;Dokploy 二期接入时失败摘要的内部端点重点验证。
- [Mosaic 持有代码托管凭据] → 全部进 secrets-management,可轮换全审计;GitHub 权限明细(含 Administration:write)写进安全文档。
- [密钥轮换传播二期前,泄露场景需手动重新部署全部引用方] → MVP 接受(引用方个位数),写进安全文档。
- [gitlab.com 免费档 PAT 绑个人账号,人走权失] → 文档明示,推荐组织用 OAuth。
- [单 Driver 首发抽象层可能有 Coolify 味] → fake driver + 套件对冲;Dokploy 二期作泛化首考。

## Migration Plan

新增部署域迁移(若干表),幂等可重复;无既有数据迁移。Coolify 验证环境使用独立 Compose，Gitea 使用 CMS Compose 的可选 `forge` profile，默认安装不变。回滚 = 停用 Target(已部署应用活在供应商侧不受影响)+ down 迁移。

## Open Questions

- 开发环境 webhook 隧道方案(仅开发态)。
- sidecar 最低主机规格官方建议值(初判 8GB,实测后定稿)。
- commit status 回写代码宿主的二期优先级。

### D16 交付工作区按依赖排序

侧边栏为「发布来源 → 部署目标 → 应用部署」。仓库/镜像是可复用的发布来源，托管连接是高级配置；首期复用 CodeSource 的类型与公开配置，不建仓库或环境新表。新应用登记以选中的来源为准并核对声明；旧登记保留已有拉取语义。发布时确认环境、目标、实际来源、域名与所需配置；默认带出同环境上次使用的目标，换目标显式选择，不迁移旧资源。现有 Coolify 资源不支持覆盖的来源/构建配置变化，部署前拒绝而不误报已下发。

部署详情按环境分开展示最新尝试、最近一次验证健康的部署与 Mosaic 接入。服务接入通过已核实的部署尝试关联，保留服务读权限边界。历史和健康各有工作区内入口；可从目标反查关联环境，移除前区分平台历史清理与供应商资源拆除。

### D17 移除部署应用回收未接入目录

应用移除、部署预留和目录回写锁定同一应用。应用环境的集成记录保留最近一次目录回写对应的部署尝试，作为所有权检查依据；目标先被拆除时仍可核对，不能只凭服务 key 的前缀回收。应用配置、集成记录和待接入服务在同一事务中清理。存在活跃部署、已激活声明或路由引用时拒绝移除。独立登记、历史和供应商资源不受影响。
