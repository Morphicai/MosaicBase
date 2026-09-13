## 1. 落地前修复（在 optimus-api 里先做，验证后再随迁移带走）

- [x] 1.1 ~~读取 reward-claim-record 现有原生 SQL `innerJoin("op_biz_activity", ...)`~~
      已确认筛选只需要 activity_code 与 type；ActivityService 可提供活动码集合
      的具体查询字段，评估 `ActivityService` 现有方法（`validateActivity`/
      `findByCode`）是否已覆盖，不足则新增方法
- [x] 1.2 ~~将该原生 JOIN 改为调用 `ActivityService` 的正规接口~~ 新增
      `findCodesByType()`，reward-claim-record 改为 `IN (:...activityCodes)`，不再跨表 JOIN
- [x] 1.3 ~~删除重复的 ActivityService 死代码~~ 已确认零调用方并删除
- [x] 1.4 ~~api 全量单测 + 手工验证~~ API 360/360 通过；临时运营账号真实调用
      奖励记录列表返回 HTTP 200，验证账号已清理

## 2. marketing-service 骨架

- [x] 2.1 ~~建 `packages/marketing-service`~~ 已建立 Nest 服务骨架，使用独立进程与 manifest
- [x] 2.2 ~~数据库连接配置~~ 使用同一 MySQL 实例，`synchronize:false`，实体只来自自身 dist
- [x] 2.3 ~~IntrospectAuthGuard 本地实现~~ 复用 partner-service 的 introspect + 本地权限判定
- [x] 2.4 ~~暴露 `healthPath`/`metricsPath`~~ 骨架暴露 `/health` 与 `/metrics-lite`，manifest 已声明

## 3. 业务模块搬迁

- [x] 3.1 ~~搬迁 activity 模块~~ 已复制到 marketing-service，并纳入 ActivityModule
- [x] 3.2 ~~搬迁 appointment 模块~~ 已复制到 marketing-service，并保留 C 端 public/client 路由
- [x] 3.3 ~~搬迁 reward-claim-record 模块~~ 已迁入并通过同进程 ActivityService 调用，未带原生 JOIN
- [x] 3.4 ~~管理页面实现~~ 已提供 Vite + React embed 管理台，复用 `@optimus/admin-embed`、
      `@optimus/permission`，构建产物由 marketing-service 静态托管

## 4. 服务目录接入与验证分流

- [x] 4.1 ~~服务目录新增 marketing-service 条目~~ seed 与开发库均已登记 `entryType=embed`、
      embed 地址、三个 API 前缀和 manifest 权限码
- [x] 4.2 ~~optimus-ui 静态路由节点下线~~ 活动配置中心、预约管理、奖励发放记录静态节点
      已下线，入口改由服务目录 manifest 动态提供
- [x] 4.3 ~~完整多进程闭环验证~~ `scripts/verify-closed-loop.mjs` 已覆盖 health、manifest、
      公开统计、鉴权边界、C 端注册/预约/状态/奖励流水、管理端活动/预约/奖励列表，
      并验证管理端能读到 C 端刚创建的数据；真实运行验证全部通过
- [x] 4.4 ~~浏览器验证管理端 embed 页操作正常~~ GUI 验证握手成功，活动管理、预约留资、
      奖励发放三个 tab 均可切换，无明显前端错误

## 5. 收尾：确认分流生效后删除 optimus-api 侧代码

- [x] 5.1 ~~optimus-api 里对应目录整体删除，`app.module.ts` 移除注册~~ 已删除
      `business/activity`、`business/appointment`、`business/reward-claim-record`，并移除模块注册
- [x] 5.2 ~~`jest.unit.config.js` 移除相关屏蔽条目（如有）~~ 未发现营销模块对应屏蔽条目；
      API 显式单测清单保持无营销残留
- [x] 5.3 ~~删除后重跑闭环验证脚本~~ API 侧原路由返回 404，marketing-service 侧
      `/biz/activity` 未认证返回 401、公开统计返回 200，smoke 脚本通过，确认请求已分流

## 6. 存量单测迁移

- [x] 6.1 ~~三个模块的存量测试随迁移搬到 marketing-service，逐个确认通过~~
      三个旧模块目录无存量 `*.spec.ts`，无需搬迁；营销服务新增的鉴权测试已纳入服务
      （现状这三个模块的测试未被记录为失衡状态，预期改动量小于
      partner-service 那次，但仍需逐个确认而非假设）
- [x] 6.2 ~~marketing-service 全量单测跑绿~~ `23/23` 通过，服务 build 通过

## 7. 验收

- [x] 7.1 ~~功能等价性~~ 真实闭环验证覆盖活动管理、预约留资 + 公开统计、奖励发放流水；
      embed 管理台三 tab 可操作，C 端创建的预约可被管理端读取
- [x] 7.2 ~~SDK 强约束验证~~ 已切换 `@optimus/server-sdk` 与 `@optimus/platform-client`；
      `pnpm check:sdk-usage` 通过，marketing-service 不再裸写平台 HTTP 调用
      接口，全部通过 `@optimus/platform-client`/`@optimus/server-sdk`
      （决策④在真实迁移场景下的第一次验证）
- [x] 7.3 ~~api + marketing-service 全量单测跑绿，提交、合并、推送~~ API `360/360`、
      marketing-service `23/23`、SDK/权限检查与 PR #7 CI 均已通过；提交 `03e435b` 已推送，
      当前执行最终合并收口
