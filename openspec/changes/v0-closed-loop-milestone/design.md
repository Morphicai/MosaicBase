## Context

`merge-main-20260920` 分支已经把悬空分支 `feature-perm-button-rollout-20260907`
的 11 个原始 commit（order-service 独立化 + Gateway Scope Routing）合并进
main，过程中发现并修复了若干跨线兼容问题（`AllowAnonymous` 签名、跨引擎数据
类型、`order-service` 接入 `@optimus/database-config`、种子数据权限命名空间
同步），验证了 835 个测试全绿、四个服务构建全部成功，并用真实 HTTP 请求走通
了一次 SQLite 零配置环境下的 setup → 登录 → 服务目录种子 → 动态菜单闭环。

这次核实的方法论是：**只以代码和真实运行结果为准，文档（`tasks.md` 的
`[x]` 标记、`design.md` 的描述）只作为"设计意图应该是什么"的参照，不能作为
"已经实现"的证据**。用这个方法论重新核实四大主题（Gateway、order-service
独立化、setup/种子数据、微服务自治）时，发现部分能力只在 SQLite 环境验证过，
MySQL/生产路径存在从未被真正走通的缺口，而且这些缺口不是"合并时丢了代码"
（已核对悬空分支原始内容与 main 独立演进的时间线，cherry-pick 没有遗漏），
是两条独立演进的线各自往前走时互相不知道对方的存在而产生的真实不对齐。

## Goals / Non-Goals

**Goals:**
- order-service 在自治程度上追平 partner-service/marketing-service（builtin
  注册、install 能力、manifest 拉取覆盖）
- 修正本次核实过程中发现的错误代码注释（`seed-definitions.ts` 里声称
  order-service 未接入 manifest 拉取的说法与 `fetchAll()` 实际行为不符）
- 记录（不擅自决策）需要用户判断的业务问题：order-service 角色权限不对称、
  微服务缺少独立文档
- 在 SQLite 零配置环境下验证一次完整闭环（覆盖 order-service 新增的 install
  能力），确认 v0.0 范围内的修改真的让三个内置服务的自治程度一致

**Non-Goals（本次明确排除，理由见下方"范围调整记录"）：**
- 不新增任何业务功能，不改变任何对外 API 行为
- 不做真实支付网关接入、不做真实浏览器点击验证（这两项仍然需要额外基础设施，
  记录为已知限制，不纳入 v0.0 验收范围）
- **不处理 MySQL 生产环境（`synchronize:false`）下应用能否在全新空库上启动
  的问题**——这不是"表结构创建方案"这个技术细节，是一个更根本的架构问题
  （应用启动阶段的 `OnApplicationBootstrap` 钩子假设关键表已存在、且没有
  防御性处理，需要系统排查全部此类钩子并决定统一的解决方式），性质上是
  独立的、比 v0.0 范围更大的工作，应该单独立 spec 处理，不塞进这次"拉齐已
  合并功能"的里程碑里
- 不推翻 `.kiro/specs/database-resilience-abstraction` 已经做出的"不改变
  `synchronize` 策略"这类决策

## 范围调整记录（2026-09-21）

tasks 阶段执行任务 1（表结构创建方案）时，用临时 MySQL 库
（`synchronize:false`）做真实验证，发现应用在**完全空库上启动阶段直接崩溃**
——不是"setup 流程走不通"，是"连 HTTP 服务都起不来，`/api/setup/initialize`
这个端点根本访问不到"。根因是 `ServiceRegistryService.onApplicationBootstrap()`
（NestJS 生命周期钩子，比任何 HTTP 请求都执行得更早）无条件查询
`op_sys_service_registry` 表且没有任何异常保护，表不存在时直接抛出未捕获
异常。

这说明"给 form/i18n 几张表补建表逻辑"这个原定方案的**前提本身是错的**——
真正的问题不是"少了几张表的建表逻辑"，是"MySQL 生产环境的应用启动流程从
未在全新空库上被真正验证过，且可能不止这一个钩子有同样的隐藏假设"。继续
在 v0.0 里深挖这个问题，会让一个原本聚焦于"拉齐已合并功能"的里程碑膨胀成
一次不受控的架构调查。

决定：把"MySQL 生产环境全新空库启动"整体移出 v0.0，作为独立问题记录（见
`TASKS.md`），需要专门的 spec 处理（先排查全部 `OnApplicationBootstrap`/
`@Interval` 钩子是否有同类假设，再决定统一的防御/启动顺序调整方案）。v0.0
范围收窄为：只处理 order-service 自治程度追平、错误注释修正、业务决策记录
这三项，用 SQLite 环境验证收尾。

## Decisions

### 1. order-service 加入 builtin-subapps，走跟其它两个服务一样的路径

`builtin-subapps.config.ts` 新增 order-service 条目。`ensureBuiltinSubappsRegistered()`/
`onboardBuiltinSubapps()` 本身是遍历配置数组的通用逻辑，不需要改代码，只需要
把 order-service 加进这个数组。

风险：order-service 当前没有 `install.controller.ts`，如果只加注册不加
install 能力，`ServiceInstallReconcilerService` 会把它判定为
`installStatus: "not_declared"`——这不是错误状态（协议本身允许服务不声明
install），但会让三个内置服务在管理界面上呈现不一致的状态（两个 installed，
一个 not_declared）。因此这次一并补上 install 能力，让三者状态一致。

### 2. order-service 新增最小 install 端点，复用 partner-service/marketing-service 的既有模式

不重新设计协议。`install.controller.ts` 的实现直接参照
`packages/partner-service/src/install/install.controller.ts`（幂等标记、
匿名内部访问、吞掉主键冲突错误），`optimus-manifest.json` 补
`"install": { "required": true, "version": 1 }`。这是复用已验证过的模式，
不是新协议设计。

### 3. 权限不对称和缺文档：记录不擅自修改

order-service 角色 2 缺少的 3 个权限码，是否要补齐是业务判断（运营角色
该不该有商品/订单写权限），不是技术缺陷，本次只在 tasks.md/TASKS.md 里
如实记录这个发现，由用户决定。三个微服务缺 README 同理记录，评估是否纳入
本次范围或者留给下一个里程碑。

## Risks / Trade-offs

- **[order-service 新增 install 能力可能暴露新的兼容问题]** → 参照
  partner-service/marketing-service 的既有模式并复用同一套测试断言结构，
  降低引入新缺陷的概率，仍需真实构建+单测+启动验证
- **[范围收窄可能让人误以为 MySQL 生产环境问题被忽略]** → 在 `TASKS.md`
  和本文档"范围调整记录"里明确写清楚这是有意识地移出范围、需要独立 spec
  处理，不是遗漏

## Migration Plan

1. 撤销已经写的、范围不足的 `ensureEntityTables()` 改动（该方案的前提已被
   证明是错的，见"范围调整记录"）
2. order-service 加 builtin-subapps 注册 + install 能力，构建+单测验证
3. 修正 `seed-definitions.ts` 错误注释
4. SQLite 环境重新走一次完整闭环验证（覆盖 order-service 的 install）
5. 记录权限不对称、缺文档、MySQL 生产环境启动问题三项发现到 `TASKS.md`，
   不擅自处理
6. 全部验证通过后，把 v0.0 范围内的变更提交、更新对应 tasks.md/TASKS.md，
   为下一步合并回 main 做准备（合并本身不在 v0.0 范围内，是下一个里程碑）

## Open Questions

- order-service 角色 2 权限是否要补齐 —— 需要用户决策
- 三个微服务是否需要独立 README —— 需要用户确认是否纳入本次范围
- MySQL 生产环境全新空库启动问题的独立 spec 何时启动 —— 需要用户排定优先级
