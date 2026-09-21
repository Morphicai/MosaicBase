## Why

`feature-perm-button-rollout-20260907`（Gateway Scope Routing + order-service
独立化）已合并进 `merge-main-20260920` 分支，过程中发现两条独立演进的线
（main 的 `subapp-lifecycle-protocol`/`onboarding-seed-abstraction`/
`database-resilience-abstraction` 三个基础设施 spec + 悬空分支的
order-service/Gateway）在集成后暴露出真实的能力不对齐，且用**代码验证**
（不是读 tasks.md 的 `[x]` 标记）核实后发现，部分被认为"已完成"的能力
实际只在 SQLite 环境下验证过，MySQL/生产环境路径存在从未被走通的缺口。

本次目标是把这几条线拉齐到同一个可信的基线：可运行、可演示、架构清晰、
功能完整，作为后续迭代的起点，称为 v0.0 里程碑。不是新增功能，是把已经
做过的工作做扎实。

## What Changes

**架构一致性（让 order-service 追平另外两个内置微服务的自治程度）**：
- order-service 加入 `builtin-subapps.config.ts`，纳入 `SetupService.
  onboardBuiltinSubapps()` 的安装向导同步安装快路径（目前只能靠 60 秒定时
  任务慢慢捡到，安装向导阶段完全没处理它）
- order-service 新增 `install.controller.ts` + manifest 里的 `install` 字段，
  补齐 `partner-service`/`marketing-service` 都有、它没有的能力
- 修正 `seed-definitions.ts` 里一条错误的代码注释（声称 order-service 未接入
  manifest 拉取，但 `fetchAll()` 的过滤条件实际会覆盖它）

**文档与澄清（不修代码，记录清楚留给用户决策）**：
- order-service 角色 2（运营）缺少 `order:write`/`product:read`/
  `product:write` 三个权限码，与仓库其它模块角色 2 权限模式（几乎全部
  read/write 成对授予）不一致——记录该差异，由用户决定是否补齐
- 三个微服务（order-service/partner-service/marketing-service）均无独立
  README，记录该缺口，评估是否纳入本次范围

**验证闭环**：
- 用零配置 SQLite 环境重新走通一次完整链路：setup → 登录 → 服务目录种子 →
  子应用自动 install → 动态菜单 → Gateway 路由（这次要覆盖 order-service
  自己的 install 能力，此前只覆盖了 partner-service/marketing-service）

**范围调整（2026-09-21，见 design.md"范围调整记录"）**：tasks 执行阶段用
真实 MySQL 库验证时发现一个比预想严重得多的问题——应用在全新空库
（`synchronize:false`）上启动阶段就直接崩溃，`/api/setup/initialize` 这个
端点根本访问不到，根因是 `ServiceRegistryService.onApplicationBootstrap()`
等启动期钩子假设关键表已存在且没有防御性处理。这不是"表结构创建方案"这个
技术细节，是一个更根本的、需要系统排查全部同类钩子的架构问题，性质和规模
都超出"拉齐已合并功能"这个里程碑的范围，**移出 v0.0，作为独立问题记录在
`TASKS.md`，需要专门的 spec 处理**。

**BREAKING**：无对外行为变化，只补齐已有能力的一致性。

## Capabilities

### Modified Capabilities

- `subapp-lifecycle-protocol`：`builtin-subapps.config.ts` 的声明范围从
  2 个内置服务扩展到 3 个，`onboardBuiltinSubapps()` 覆盖 order-service
- `order-service-runtime`：新增 install 能力，追平其它两个内置微服务

## Impact

- `packages/optimus-api/src/system/service-ops/builtin-subapps.config.ts`
- `packages/optimus-api/src/shared/database/seed-definitions.ts`
- `packages/order-service/src/install/`（新建）
- `packages/order-service/src/optimus-manifest.json`
- 不影响任何已有对外 API 行为
