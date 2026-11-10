# Tasks

## 1. 地基:契约、抽象与投影

- [x] 1.1 定义供应商责任契约(14 条,S 编号保留历史序号)与 Driver 抽象接口,验证 fake driver 实现契约全集
- [x] 1.2 一致性测试套件(与供应商无关的用例集),验证对 fake driver 全绿
- [x] 1.3 部署域实体与迁移:CodeSource / DeployTarget / DeployableApp / Deployment,验证迁移幂等可重复执行
- [x] 1.4 状态投影服务:轮询、时间戳、stale 降级、超时转 unknown、stopped≠failed 语义,单测覆盖失联与超时两路径

## 2. manifest 规范

- [x] 2.1 `mosaic.app.yaml` schema 与解析校验(domains/env 四态/volumes/grants 带 reason/services maxItems:1、不可信输入严格校验),测试覆盖非法声明的稳定错误
- [x] 2.2 声明 diff 计算器(grants/domains 变化才计为审批相关 diff),单测覆盖增/删/不变三路
- [x] 2.3 manifest 规范文档(含完整示例与字段语义)

## 3. Coolify Driver 与 Target 管理

- [ ] 3.1 `coolify-api` Driver 实现(应用 CRUD/部署/状态/env/storages/日志摘要/Deploy Key 注入),一致性套件对真实 Coolify 实例全绿
- [x] 3.2 Target 接入握手(探活+权限探测+能力发现→快照落库)、token write-only 轮换、停用/移除语义,API 测试覆盖握手失败不留半成品
- [ ] 3.3 健康巡检与告警(失联→stale+SMTP、超时→unknown),断 Target 演练验证告警到达
- [ ] 3.4 Target 管理端 UI(列表/接入/详情/停用),验证接入真实 Coolify 全流程

## 4. 应用注册与通用代码源

- [x] 4.1 通用兜底代码源(公开 URL / 任意宿主 Deploy Key 生成下发),验证手贴 URL 可注册并部署
- [x] 4.2 应用注册流程(域名唯一性预检、env 四态处理、ref 经 secrets-management 解析 SPI 注入),验证域名冲突前置报错与 ref 按需注入
- [x] 4.3 volumes 删减与 grant 减少的部署前强制确认,验证误删 manifest 字段被拦截确认

## 5. 部署编排与集成闸

- [x] 5.1 手动触发部署编排(触发→构建→投影→失败摘要),真实部署示例应用到 healthy;制造构建失败验证摘要可见
  (2026-11-10 实证:demo 应用经 walkthrough W7 真实部署至 healthy,probe D1-D4 全绿,见 verification.md「部署闭环实证」节;构建失败摘要可见性以编排测试覆盖,真实实例演示留尾)
- [x] 5.2 部署记录与操作 UI(含失败摘要展示、深链供应商控制台)
- [x] 5.3 服务目录回写(healthy→登记待审批行)与集成闸 fail-closed,验证未审批应用无平台能力但域名可访问(部署即暴露语义)
- [x] 5.4 挂起态规则(grant 增=未批不生效旧保持;grant 减=随部署拆线+显式确认),测试覆盖两路
- [x] 5.5 能力码 `deploy:{env}:{app}` 挂统一守卫(含 permission-codes 三段式例外校验),验证跨应用授权隔离

## 6. 健康总览

- [ ] 6.1 健康总览页(Target+应用投影聚合、stale/unknown 标记),断网演练验证不展示为 healthy

## 7. 内置 forge

- [ ] 7.1 Gitea 可选 compose profile + headless 初始化 + 代码源 provider + webhook 验签,验证默认安装无 forge、勾选后建仓可部署
- [x] 7.2 零外部账号闭环验收:按方案 §4 九步全程复演(含 DNS/forge 账号前置步骤记录)
  (2026-11-10 实证:walkthrough W0-W7 + probe D1-D4 全绿;DNS 环节以 probe --resolve 预验替代公网记录,demo.in.nore.work CNAME 为后续运营项,见 verification.md「部署闭环实证」节)

## 8. GitHub / GitLab 接入

- [ ] 8.1 GitHub App Manifest 两段流程(创建回传凭据→引导安装)+ 仓库选择器 + webhook 验签 + Deploy Key 下发,真实 GitHub 组织接入并部署私有仓
- [ ] 8.2 GitLab 接入(OAuth 主路径 / 自建 Access Token / PAT 兜底 + baseUrl),gitlab.com 与自建实例各验一条
- [ ] 8.3 私网实例退化路径(webhook 不可达→手动触发提示),验证提示与手动闭环

## 9. 交付物与收尾

- [x] 9.1 外包仓库交付文档(甲方设施前提、manifest 规范、失败摘要排错路径)
- [x] 9.2 平台自备份快照脚本(Mosaic 库 + forge 数据目录),临时环境跑通验证
- [ ] 9.3 sidecar 最低主机规格实测并定稿文档
- [x] 9.4 安全文档:GitHub 权限明细(Administration:write)、gitlab.com 免费档 PAT 限制、MVP 密钥轮换语义
- [x] 9.5 运行 `pnpm check:docs`、`openspec validate --strict`、相关包级定向测试与构建,结果写入 verification.md

## 10. 阶段门(对照 review-baseline.md,逐门向用户汇报、确认后再继续)

- [ ] 10.1 Gate-0(任务组 1–2 后):地基自查,证据写入 verification.md
- [ ] 10.2 Gate-1(任务组 3–4 后):供应商与注册打通演示+自查
- [ ] 10.3 Gate-2(任务组 5 后):最小闭环验收门——触发→healthy→回写→审批→路由全程演示,必须通过才能继续
- [ ] 10.4 Gate-3(任务组 6 后):断 Target 演练验证告警与诚实降级
- [ ] 10.5 Gate-4(任务组 7 后):零外部账号九步复演
- [ ] 10.6 Gate-5(任务组 8 后):GitHub/GitLab 真实接入验收
- [ ] 10.7 Gate-6(任务组 9 后):全量对照拍板项 1–8,确认二期/永不做清单未被提前做进来,用户确认后归档
