# Design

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

供应商是状态唯一事实源;Mosaic 存带时间戳的轮询投影。失联 → 标 stale 并告警,展示「最后已知状态」,绝不误报 healthy;轮询超时 → unknown(不允许卡在 deploying)。MVP 轮询有分钟级延迟,「最后一跳」深链供应商控制台。

### D4 统一 Deploy Key 通道

供应商拉私有代码统一走 Mosaic 生成并下发的 Deploy Key(契约 S2 git-deploykey 形态;Coolify private-deploy-key 已核实)。GitHub 安装 token 等代码源凭据不过供应商的手,全部进 secrets-management。

### D5 暴露面治理:部署即暴露,域名即声明

域名是 manifest 的按环境声明;注册时全实例唯一性预检;控制面只把**已批准**的域名声明下发供应商,未批准的变更不下发。集成闸守的是平台能力(自省/授权/路由),不假装守住暴露面;TLS 终止归供应商。备选「入口统一走 Mosaic 网关」否决——违反「执行归供应商」纪律线且改动大。

### D6 集成闸语义

fail-closed;粒度 = 应用 × 环境;批准即持久,仅当 manifest 的 grants/domains 声明 diff 才重新待审批。挂起态:grant 增加 → 新增部分未批不生效、已批保持;grant 减少 → 随下一次部署拆线,部署前显式确认;volumes 删减 → 部署前强制确认提示。部署权限码 `deploy:{env}:{app}`(通配匹配),复用平台统一守卫,不手写 includes。

### D7 代码源四形态

GitHub App(每实例经 Manifest 流程自建:创建回传凭据进密钥管理,再跳转安装拿 installation;webhook 直达需实例公网可达,私网退化手动);GitLab(gitlab.com 免费档主路径 OAuth,PAT 兜底;Access Token 仅自建/付费档;自建实例配 baseUrl);内置 Gitea(可选 compose profile,headless 初始化;Forgejo 可换,共享 Gitea v1 API,驱动层通吃,hard fork 后选定不换);通用兜底(公开 URL / 任意宿主 Deploy Key)。仓内协作(PR/Issue)深链原生界面,不进 Mosaic。

### D8 编排最小化

MVP 仅手动触发(管理端/未来 CLI);不编排回滚与预览;构建/日志/监控深链供应商。push 自动部署为二期第一项(webhook 接收器随代码源接入已建成)。

### D9 告警边界

告警触发器只有两个:供应商失联、投影超时;通道复用 SMTP。应用级运行告警以供应商通知为准,Mosaic 不重复建设。

## Risks / Trade-offs

- [Coolify API token 无 headless 通道] → sidecar 接线为「安装器拉起+引导一键建 token」半自动;不采用非官方 DB 注入;安装文档随 Coolify 版本实测维护。
- [供应商 API 快速演进] → 一致性套件逐版本实测;Dokploy 二期接入时失败摘要的内部端点重点验证。
- [Mosaic 持有代码托管凭据] → 全部进 secrets-management,可轮换全审计;GitHub 权限明细(含 Administration:write)写进安全文档。
- [密钥轮换传播二期前,泄露场景需手动重新部署全部引用方] → MVP 接受(引用方个位数),写进安全文档。
- [gitlab.com 免费档 PAT 绑个人账号,人走权失] → 文档明示,推荐组织用 OAuth。
- [单 Driver 首发抽象层可能有 Coolify 味] → fake driver + 套件对冲;Dokploy 二期作泛化首考。

## Migration Plan

新增部署域迁移(若干表),幂等可重复;无既有数据迁移。sidecar 为可选 compose profile,默认安装不变。回滚 = 停用 Target(已部署应用活在供应商侧不受影响)+ down 迁移。

## Open Questions

- 开发环境 webhook 隧道方案(仅开发态)。
- sidecar 最低主机规格官方建议值(初判 8GB,实测后定稿)。
- commit status 回写代码宿主的二期优先级。
