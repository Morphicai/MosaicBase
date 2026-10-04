> 历史快照：文档治理前的原文件，不代表当前进度或待办。当前入口见根目录对应文档。

# ROADMAP — Optimus CMS 中台化路线图

> 导航文档。回答三个问题：**现在在哪 / 下一步做什么 / 做完了怎么算数**。
> 最后更新：2026-09-16。
>
> 与其它文档的分工：本文件是**全局视图与阶段判据**；`ARCHITECTURE.md` 是**终局架构
> 与层间依赖规则**；`docs/history/HANDOFF_2026-08-31.md` 是**已归档的架构决策来龙去脉**
> （2026-08-31 交接快照，8个变更全部完成，核心结论已被本文件吸收，仅供历史考古）；
> `TASKS.md` 是**迭代级流水账**；
> `openspec/changes/<name>/` 是**单个变更的四件套**；`openspec/specs/` 是**已交付能力的
> 规格基线**（归档时自动累积）。
> 冲突时以 `openspec list` 的实际任务进度为准，文档一律次之。

---

## 一、终局

把 `optimus-api` 收敛为 L1 平台服务与 Gateway 宿主，业务域按团队边界拆成独立进程；
所有页面、Public API、Admin、Internal 请求均只从统一 Gateway 进入。

```
L0 接入层     optimus-ui / optimus-next / zone-activity / embed 宿主
              只做渲染、路由分发、iframe 挂载,零业务逻辑
                              │  依赖 L1 契约;对 L2 的依赖经服务目录间接化
L1 中台基础能力  optimus-api(收缩后) + agent-service + 六个共享包
              中台团队独占维护,业务团队只消费;不依赖任何人(叶子)
                              ▲
L2 业务领域服务  partner-service ✅ │ marketing-service ✅ │ order-service 🔧
              contact(商业合作域,明确不拆) · 彼此只走 HTTP
```

> **完整终局架构图、每层的成员与职责、层间依赖的具体接口、服务目录如何驱动五条
> 链路、终局部署拓扑、依赖规则总表 —— 全部见 `ARCHITECTURE.md`。**

**终局判据**：`optimus-api` 的 `src/business/` 下只剩 contact；三个业务域各自独立进程、
独立 Dockerfile、独立子域名；新增一个业务服务的成本 = 登记服务目录 + 起进程。

---

## 二、当前坐标（2026-09-13）

当前集成基线：`feature-perm-button-rollout-20260907`。权限、manifest、营销域/订单域
业务实现已完成主要闭环；`platform-gateway-scope-routing` 已完成实现和真实多进程验证。
本轮复盘又补齐了平台路由旁路、embed 静态资源挂载、Internal Plane 入口认证和全量安全
GET smoke，当前剩余工作是提交/CI 收口与后台登录后的人工交互验收。

> 2026-09-05 补推了积压的 28 个提交。在那之前 ①⑤⑥②③ 都只存在于本机，
> `sdk-usage` 这条 CI 因为不在远端而完全没生效——**写好不等于生效**，
> 台账里当时还写着“与 origin 同步”。

| 维度 | 状态 |
|---|---|
| 已归档变更 | 26 个（`openspec/changes/archive/`） |
| 规格基线 | 36 个能力（`openspec/specs/`） |
| 活跃变更 | 5 个（以 `openspec list` 为准）：`extract-order-service`、`gateway-runtime-hardening`、`micro-frontend`、`platform-closed-loop`、`v0-closed-loop-milestone`——`platform-gateway-scope-routing` 已于 2026-09-13 归档，`decouple-frontend-backend` 是空目录残留（待清理，非活跃变更） |
| 独立业务服务 | partner/marketing/order 三个进程均已独立运行；`extract-order-service` 仍有 4 项收口任务 |
| 主线进度 | 阶段一 ✅ · 阶段二 ✅ · 阶段三 ✅ · 阶段四 Gateway 已实现待收口 · 阶段五 Mock 业务闭环 ✅ |
| CI | 2 条检查（`sdk-usage` / `perm-codes`），PR #6 均已通过 |
| SDK 消费方 | **2 个**——partner-service、marketing-service 均已使用 `@optimus/server-sdk` 与 `@optimus/platform-client`；平台级裸 HTTP 客户端已清除 |
| grants 生效点 | **2 个**（⑦ 的两个路由）——信任模型从「可配置但未生效」变成「真的在拦」，⑧⑨ 已有可复制的样板 |
| 权限模型 | 三段码、统一判定、授权的授权、按钮级权限、具体授权落库均已完成。营销域迁移后旧 `platform:activity/appointment/reward-claim` 授权已直接改到 `marketing-service` namespace；`permission-model-gaps` 21/21 ✅ |
| 子应用自声明 | manifest 协议 v1、拉取、解析、指纹、归属校验、落库、历史、裁决入口、真实授权验证、version 校验、registry 降级与最终护栏均已完成；`partner-service`、`demo-activity`、`zone-activity` 均有声明。`subapp-manifest-registration` ✅ 已归档 |

已归档的最新支付变更：`payment-provider-abstraction`。Mock provider、provider registry、订单域不可变事件留痕与数据库迁移均已完成；本轮 `product-catalog-purchase-loop` 又补齐商品维护、服务端定价、商品快照和幂等履约；真实支付渠道接入另行排期。

活跃变更的性质要分清，混在一起看就会迷路：

| 变更 | 进度 | 性质 |
|---|---|---|
| `extract-order-service` | 17/21（4 项待完成） | 主线 · 阶段五 · 原代码切除完成，剩真实支付回调专项 |
| `product-catalog-purchase-loop` | ✅ 已完成并归档 | 主线 · 商品目录→下单→Mock支付→履约闭环 |
| `platform-closed-loop` | 21/22 | **收口欠账**，差真实 AI key 验收，见 §七 |
| `gateway-runtime-hardening` | 见 `openspec show gateway-runtime-hardening` | Gateway 运行时边界收口（平台路由旁路、Internal Plane 认证等），`platform-gateway-scope-routing` 已归档后新开的收口变更 |
| `v0-closed-loop-milestone` | 见 `openspec show v0-closed-loop-milestone` | 拉齐 order-service 与另两个内置微服务的自治程度，属于 v0.0 里程碑基线校正 |
| `micro-frontend` | 16/19 | **有意挂起**，触发条件未到，见 §七 |

> **原先的前置依赖已经解除**：manifest 的 9.1 / 9.2 已完成，后端汇总接口现在
> 能提供平台与子应用的动作集合，开发库一次性展开也已执行并通过可达性基线。
> 权限数据闭环已完成：动作目录、授权界面、seed、开发库和真实登录验证均已对齐。
> 权限模型与 manifest 扩展基础均已收口并归档。第一个真正业务子应用
> `extract-marketing-service` 已完成实现、真实验证、合并与归档，当前 `extract-order-service` 已完成前置、骨架、manifest、管理台、服务目录接入、动态分流与原代码切除；`product-catalog-purchase-loop` 已补齐一方商品到购买的 Mock 闭环。下一步不是继续堆支付逻辑，而是单独立项接入真实 provider，随后再用订单事件和受控 adapter 支撑营销活动及二方/三方扩展。

---

## 三、阶段与依赖

```
阶段一 平台基座 ✅ ────► 阶段二 首次拆分+分层定案 ✅
                                    │
                                    ▼
        阶段三 L1 能力补齐
        ② environment-info ✅ ────► ③ client-sdk ✅
        ④ embed-submenu ✅
                    │
                    ▼
        阶段四 拓扑与信任边界
        ⑤ gateway-topology ✅（历史拓扑基线）
        ⑥ trust-model ✅ ◄──── ① service-token ✅
                    │
                    ▼
        ⑦ user-profile-query ✅（⑥ 的 grants 的第一个真实消费方）
                    │
                    ▼
        阶段五 ⑧ extract-marketing ──► ⑨ extract-order
               （均依赖 ③⑤⑥；⑨ 建议晚于 ⑧）
                              │
                              ▼
        ⑩ product-catalog-purchase-loop ✅
           商品目录 → 下单 → Mock 支付 → 幂等履约

        ⑪ platform-gateway-scope-routing（实现完成，当前收口）
           /{scope} · /api/{scope} · /admin/{scope} · /internal/{scope}
```

**为什么是这个顺序**（每次想抄近路时回来读一遍）：

1. **⑤⑥ 必须在 ⑧⑨ 之前，理由是同一条。** 生产网关自项目初始化后从未改过、只认识
   三个进程；信任模型至今是空白。**每多拆一个服务，这两个缺口就各重演一次**——
   网关多一处要配，信任边界多一处要补。现在只有 partner-service 一个真实案例，
   且它尚未在业务接口上消费 service token，是修复成本最低的窗口。⑥ 是 BREAKING
   变更，迁移面现在接近于零，晚做只会更贵。
2. **⑦ 现在依赖 ⑥。** 原先它悬着一个"要不要限定哪些服务能查全量用户资料"的待拍板
   项，那不是个特例判断，而是信任分级的一个应用——答案由 ⑥ 的 grants 给出
   （`user-profile:read-basic` vs `read-full`）。所以它从阶段三挪到 ⑥ 之后。
3. **⑧ 必须在 ⑨ 之前。** 营销域内部耦合简单；订单域涉及支付回调这条收入关键路径。
   先用营销域把「迁移路径 + SDK 强约束 + 新网关拓扑 + 信任模型」一起验证一遍。
4. **③ 必须在 ⑧⑨ 之前。** 拆分过程中业务服务需要消费平台能力，没有 SDK 就会退化成
   裸写 HTTP —— 那正是这轮架构要消灭的东西。

> **⑥ 的由来**（2026-09-05）：用"外包团队交付业务服务"和"低代码/AI 生成页面"两个
> 未来确定要支撑的场景压测现有分层，结论是骨架成立、**信任模型是空白**。现有分层的
> 设计假设是"不同的内部团队"，而外包（不可信的代码提供方）和低代码（运营/AI 产出的
> schema 是不受控输入）都突破了这个假设。三处实证见 `platform-trust-model/design.md`
> 的 Context 一节——不是假想缺陷。

---

## 四、阶段完成判据（DoD）

判据只认可**可执行的验证**，不认"代码写完了"。

### 阶段三 · L1 能力补齐

| 变更 | DoD |
|---|---|
| ② environment-info ✅ | 根域名 / cookie 域可经接口查询；至少一个消费方（③ 或 ⑤）真实取到值 —— ③ 的 `getEnvironment()` 已真实取到 |
| ③ platform-client-sdk ✅ | `@optimus/platform-client` 发布到 workspace；**CI 静态扫描能拦住违规写法**（裸写 `/auth/introspect`、跨业务 `@InjectRepository`）——不是"建议使用"，是"不这样过不了检查"。两条规则均已实现并验证 |
| ④ embed-submenu ✅ | 一个服务在管理端渲染出多个子菜单，权限码分别生效 —— 数据层与映射层已验证（真实库 + 26 例单测）；**侧边栏的浏览器目视确认待人工**（需管理员登录） |

**阶段三整体 DoD**：partner-service 里所有"因为没有平台能力而临时凑合"的写法全部
被替换，`client-upload`/`client-shorten` 与 `auth/introspect` 均走官方 SDK，且 ⑧⑨
的服务骨架不再需要新增平台能力客户端。

### 阶段四 · ⑤⑥⑦ 拓扑与信任边界

拆分之前必须先修对的两件基础设施，加上被它们解锁的一个能力。

**⑤ gateway-topology DoD**：历史 Caddy/Zone 基线已经完成；当前
`platform-gateway-scope-routing` 进一步把 C 端、Admin embed、Zone 和 Internal 调用统一
到 `optimus-api` 的 Gateway Module。Caddy 只转发 `/api/*`、`/admin/*` 到 Gateway，
不再建立业务服务直连站点。

**⑥ trust-model DoD**（BREAKING，三条缺一不可）：
1. **冒充在密码学上不可行** —— 用 A 服务的派生密钥签发 `sub=B` 的 token，自省返回
   `active: false`。不是"约定不给密钥"，是给了也冒充不了别人
2. **能力是配置出来的** —— 模拟一个 `third-party` 服务：默认零 grant、调受保护接口被拒；
   授予单项后仅该项可用；调整 grants 无需重签 token 或重启
3. **授权不可经用户身份绕过** —— 转发高权限用户 token 不会提升服务级能力

已拍板：service token 改每服务独立密钥；需要信任分级；**可访问什么必须是可配置的**
（所以级别只给默认值，`grants` 才是运行时权威）；三方服务数据库独立。

**实施状态（2026-09-05）：26/28，DoD 三条全部通过，且已在真实环境验证。**

真实环境验收（optimus-api:8084 + MySQL）覆盖了八点：补列脚本落地、正常签发自省、
**冒充失败**（持 A 的密钥签 `sub=B` → `active:false`）、**旧共享密钥模型失效**、
**三方默认空 grants**、**授权变更后同一 token 未重签即生效**、拼错的 grant 被拒、
改名不重置授权。验收数据已清理，环境还原。

剩 6.6 台账回写与 6.7 合 main。
测试基线：optimus-api 155/155、server-sdk 13/13、partner-service 110/110。

**⑦ user-profile-query DoD**：跨服务按 uid 查到资料；**partner-service 的 username
快照漂移问题被消灭**（已验证的真实缺陷，不是假想）；`read-basic` / `read-full`
两级由 ⑥ 的 grants 控制。

> 原先悬着的"限不限定哪些服务能查全量用户资料"**已由 ⑥ 关闭**，不再是待拍板项。

### 阶段五 · ⑧⑨ 业务域拆分

两个变更共用同一套七组模板（partner 踩出来的路径）：
落地前修复 → 骨架 → 搬迁 → 目录接入验证分流 → **确认分流生效后**才删原代码 → 单测迁移 → 验收。

**DoD**（每个）：
- 复用 `verify-closed-loop.mjs` 的结构写出该域的闭环脚本，打**真实多进程实例**
  （不是 mock，也不是单服务隔离的 e2e —— 那测不出跨服务分流是否真接通）。
  partner-service 那次是 33 项断言覆盖 C 端全流程 + 管理端全流程 + 跨端账本一致性，
  规模作为参照
- 全量单测绿；optimus-api 侧原代码已删且 optimus-ui 侧残留页面同步清理
- ⑨ 额外：**支付回调路径切流前后逐字节比对**，这是全程风险最高的一点

> ⑧ 实施前要读代码确认：`ActivityService` 现有方法是否覆盖 reward-claim-record 那处
> 原生 JOIN 所需的全部字段。**不要在设计阶段猜**。

### ⑩ 商品到购买闭环

`product-catalog-purchase-loop` 已完成并归档。一方 order-service 当前具备：

- 数据库商品目录、后台创建/编辑/上下架，`productCode` 不可变；
- C 端只读取 active 商品，订单金额由服务端目录决定，并保存商品快照；
- 统一 `/pay` 支付入口和 Mock provider；
- 不可变订单事件、唯一履约记录、幂等履约和失败重试；
- order-service 内部订单/商品模块按权限分别显示，入口权限支持 OR 语义。

本阶段的边界：Mock provider 只用于 development，内置履约 handler 明确是 demo，不代表
真实游戏权益已经发放；真实微信/支付宝/聚合支付、库存/退款/优惠券、营销活动和二方/三方
远程履约另开 OpenSpec。具体接口和已验证场景见 `docs/ORDER_PURCHASE_LOOP.md`。

---

## 五、贯穿全程的不变量

任何阶段都不能破的规则。破了就是在给下一个阶段挖坑。

1. **服务目录是唯一事实源。** 探测 / 动态菜单 / Agent 工具发现 / 路由分流全部读它。
   新服务"登记即接入"，不允许任何一处硬编码服务地址绕过它。
2. **业务服务之间只走 HTTP。** 禁止跨业务 `@InjectRepository` 别人的 entity、禁止原生
   SQL 跨表 JOIN 别人的表、禁止裸写 HTTP 调 `/auth/introspect`（走 SDK）。
3. **先验证分流，再删原代码。** 拆分变更的第 5 组永远排在第 4 组之后，双跑阶段不许压缩。
4. **迁移不是搬运。** 迁移是给沉睡代码做第一次真实体检。partner 那次挖出表名前缀漏写、
   审计表从未建过、守卫挂错类型、`depth` 被硬编码忽略——全部集中在"业务代码从未被真实
   调用路径触达过"这个模式。**⑧⑨ 要预留体检时间，别按纯搬运估工时。**
5. **`DB_SYNCHRONIZE` 永远是 false**，表名前缀 `op_sys_*` / `op_biz_*` 按归属选。
6. **每个变更完成后立即 `openspec archive`。** 这次一口气积压了 11 个未归档变更，直接
   后果是扫一眼目录分不清"在做的"和"做完的"。
7. **安全边界靠机制，不靠约定。** 能被"只要谁不把密钥给错人就没事"
   这类话术描述的保证，都不是保证。判据：假设对方拿到了他能拿到的一切，攻击是否
   仍然不可行。应用层的边界规则（如"禁止跨业务 JOIN"）对不可信的代码提供方一律无效。

8. **信任级别决定做不做，不决定要不要防。**（2026-09-05）判断一项安全约束该不该现在做，
   问的不是"外部方会不会作恶"，而是"内部模块出 bug 或被攻破时会怎样"。按前者会漏掉
   一大批约束——幂等、额度、审计这些在纯内部场景下同样防资损。

---

## 六、范围决策：先一方二方，三方暂缓（2026-09-05）

**当前只做一方（内部团队）与二方（内部独立团队）场景，三方（外部合作方）后续再启动。**
理由：三方是当前不存在的场景，一方二方是每天在跑的；为不存在的场景先建能力，
容易设计出用不上的东西。

三方的方向已定，启动时直接实施：**不接受成品交付，只接受源代码，由平台审计、构建、
部署**（源码审计 / 构建期密钥注入 / 默认禁止出网 / 存储由平台提供）。
详见 `docs/SECURITY_MODEL.md` §八。

**这个决策带来一次优先级重排** —— 之前按"防外包"论证的缺口，剔除三方场景后重新分类：

| 缺口 | 三方专属？ | 结论 |
|---|---|---|
| grant 作用域（`points:grant` → `points:grant:<taskCode>`） | ❌ | **保留**，一方也要 |
| 幂等键由平台定 | ❌ | **保留**，当前 `eventId` 由事件内容生成，能构造事件就能绕过幂等 |
| 发放额度封顶 | ❌ | **保留**，防 bug 导致的失控发放 |
| 发放审计 | ❌ | **保留**，出事要能查 |
| 用户标识化名（pairwise ID） | ✅ | 暂缓 |
| 合作方数据托管 | ✅ | 暂缓 |
| 用户 token 转发缺口 | 主要 ✅ | 暂缓（一方同批人同部署，风险可接受） |

**保留的四条构成一个候选变更**（暂名 `platform-capability-constraints`）：它们是纯粹的
业务健壮性问题，与信任级别无关——幂等能被绕过、发放无上限、发完查不到，在纯内部场景
下同样会造成资损。排期位置待定，不阻塞 ⑤。

> 当前实现已统一修正这处冲突：embed 页面/API 也进入 `/admin/{scope}/*` Admin Plane，
> 不再由浏览器直连业务服务；未来第三方源码部署继续沿用同一入口并叠加构建/运行时隔离。

---

### 商品闭环之后的执行顺序

1. **真实支付 provider 与对账**：继续复用 `PaymentProviderRegistry` 和订单事件，单独接入
   微信/支付宝或聚合渠道；必须补齐验签、支付查询、退款边界和对账留痕，不能把 Mock
   直接替换成真实渠道。
2. **营销/预约活动**：以订单事件和受控同步 adapter 为入口，活动服务不能直接写订单库；
   发放积分/奖励必须由平台积分引擎按业务规则和幂等键决定，活动方只提交受控能力调用。
3. **二方接入**：先实现平台内受控的远程履约 adapter，使用独立服务身份、最小 grants、
   事件订阅和 `orderNo` 幂等键，二方服务不共享订单数据库。
4. **三方接入暂缓**：启动时只接收源代码，由平台审计、构建、密钥注入和部署；默认禁止
   直连核心数据库，不能把成品 URL 或数据库凭据交给合作方。

## 七、不在主线上的两笔账

**`platform-closed-loop` 21/22 —— 收口欠账，2026-09-12 已收 2/3。**
ai-writing-assist 的代码全部写完（AiService、`POST /api/ai/assist` + 限频、编辑器入口）。
3.4 的三条验收里，**无 key 配置提示**与**限频 429** 已在真实环境验过
（返回明确的缺失变量清单、无堆栈；累计第 7 次调用 429 且不进入模型调用）。

剩最后一条：**真实生成一篇摘要并保存为文章**，阻塞于本地没有 AI key。
配置 `AI_BASE_URL` / `AI_MODEL` / 模型密钥后即可补验，这是本变更唯一剩余部分。

**`micro-frontend` 16/19 —— 有意挂起，不是烂尾。**
迭代四（标准 v0→v1 校准、基座 loader、`entryType` 加 `module`）的触发条件写死在 tasks.md 里：
"第一个真实深度集成模块出现"。partner-service 走的是 embed iframe 而非 module，条件还没到。
**不要在条件到达前开工**，也不要归档——它是活的标准。

> 附带说明：`openspec validate --all` 会报 `micro-frontend` 一条 ERROR（没有 specs 目录、
> 解析不出 delta）。这是它建立时就有的状态，**不是被谁改坏的**。迭代四的标准要"以真实
> 用例校准 v0→v1"，现在补 spec 等于凭空猜，所以有意不补——等触发条件到达、开工时
> 一并补齐；若届时仍无 spec，归档需加 `--skip-specs`。

---

## 八、技术债台账（与主线的关系）

分三类。只有第一类会咬人。

**已清掉（2026-09-05）**
- ~~测试里的表名过期~~ —— 实际是 **9 处**（比原记录的 4 处多，还涉及 `sys_role` 与两个
  e2e spec 文件），已全部改为 `op_sys_*` 并逐条对真实库验证 SQL 可执行
- ~~`packageManager` 与 lockfile 矛盾~~ —— 声明 `8.15.1` 但 lockfile 是 `9.0`，
  **按声明版本装依赖直接失败、生产镜像构建不出来**（⑤ 就是被这条卡住的）。
  已统一到 `pnpm@9.15.4`
- ~~`batchTransformUrls` 尾斜杠~~ —— 已补归一化并验证：无尾斜杠 env 从
  `comimg1.jpg` 修正为 `com/img1.jpg`，带尾斜杠不产生双斜杠，非 OSS 路径不受影响

**会咬人的（建议尽早处理）**
- **`RolesGuard` 的清单描述曾是错的，注意**：它**不是"已无调用点"**——
  `admin-order.controller.ts:17` 与 `database-backup.controller.ts:24` 都还在
  `@UseGuards(JwtAuthGuard, RolesGuard)`。其权限比对整段被注释、末尾无条件
  `return true`，对非超管一律放行。当前无害（全局 `UnifiedAuthGuard` 先执行且已
  fail-closed），但**谁若以为它在起作用就会误判安全性**。删除前需单独验证这两个
  controller 的权限声明是否完整

**加固项（不阻塞主线，但越早越省）**
- **一方服务的 DB 账号收窄**：`partner-service` 目前是 `DATABASE_USERNAME=root` +
  与主服务同库。改成每服务一个只授自己 `op_biz_*` 表权限的账号，就能把"禁止跨业务
  JOIN"这条应用层约定变成数据层强制。改动量极小。
  **注意这与 ⑥ 的"三方服务数据库独立"是两件事**——三方隔离是必须（不可信提供方），
  一方收窄是加固（防误用）。不拆库，只拆账号

**partner 迁移的清理尾巴（应随 ⑧ 一起做掉，同类工作合批）**
- `optimus-ui`：`pages/{partner,partner-management}`、`pages/external-task-review`、
  `system/views/PartnerDataManagement.jsx`、三个 `*PartnerService.js` —— 全部无 import 引用
- `optimus-api`：`ClientUserAuthGuard` + `require-client-user-auth.decorator.ts` 已无调用点
- embed 端 React 胶水代码抽进 `@optimus/admin-embed`（已排进 ③）

**可延后**
antd v4→v5 弃用 API、dashboard 数据源、
GameWemade 废弃 env 变量、i18n-platform 内部化、
ComingSoon 文档页、ArticleSDK 双实现合并。
（`@optimus/common` 未导出文件评估已于 2026-09-22 完成，5 个死文件已删除，见 TASKS.md）

---

## 九、权限模型改造（与主线并行的一条支线）

设计定稿见 **`docs/PERMISSION_MODEL.html`**（现状梳理、四个视角、明确不做的清单）。
这条线的目标是给后续子应用开发提供稳定的声明、授权和判定基础，现已完成并归档。

| 期 | 内容 | 状态 |
|---|---|---|
| 一 | `@optimus/permission` 核心与 `defineCatalog` | ✅ 已归档 |
| 二 | 扁平码迁三段式、统一判定、授权约束、按钮级权限 | ✅ 代码与验证完成 |
| 三 | 原计划的权限码表/菜单表 | ↪ **取消该路径**，改为构建期权限目录 + manifest 汇总 |
| 四 | 版本化 manifest 拉取、子应用权限汇总、状态展示与裁决 | ✅ 已归档 |
| 四·一 | 具体授权码落库与初始化数据收口 | ✅ 21/21；seed、开发库、真实登录、新增动作与运行时旁路验证均完成 |

**不做兼容层**（2026-09-06 拍板）：项目尚未上线，没有存量用户依赖这批码；
双格式解析的维护成本会一直挂着。代价是第二期必须原子完成——但接口已 fail-closed，
**迁错会立刻 403 而不是静默放行**，错误可见。

> 下面的「第二期开工前盘点」和「第三期」文字保留为历史决策记录；当前状态以本节、
> `openspec list --json` 和各变更的 `tasks.md` 为准。

### 第二期开工前的盘点结果（2026-09-06）

**已拍板**：菜单容器节点不要权限码，可见性靠 `hasChildPermission` 从子节点推导。
> 这条有硬依赖：`hasChildPermission` 现在是坏的（把 `isDynamicMenu` 当成有权限，
> 就是下方缺陷 ①）。**必须先修它，这条决定才成立。**

盘点 `@Perm` 与 `SYSTEM_ROUTES` 后发现，**菜单码与接口码只有 16/33 对得上**：

| | 数量 | 说明 |
|---|---|---|
| 菜单叶子 ∩ 后端 `@Perm` | 16 | 一致，可机械改名 |
| **菜单有码、后端零接口在用** | **17** | 纯"菜单显隐开关"，不是访问控制 |
| **后端在用、但是菜单容器节点** | **3** | `ContentManagement`（守 category/article-version/ai）、`ConfigCenter`（守 contact）、`PermissionManagement`（守 perm） |

**这推翻了一条我先前写下的论断。** 我曾说"同一个码同时管接口和菜单，好处是不会出现
菜单看得见、接口 403"——**这个性质在本代码库并不成立**。现成的反例：分类管理菜单挂
`CategoryManagement`，而它调的 category 接口要 `ContentManagement`；只持前者的角色
会看得见菜单、点进去 403。

#### 逐个排查后（Docker 起回来查了真实数据），结论比预想的清楚

三个"后端零接口在用"的可疑码，**都不是安全问题**：

| 菜单码 | 它调的接口要什么码 | 性质 |
|---|---|---|
| `DictionaryManagement` | `DataCollections` | 菜单细、接口粗 |
| `ShortToken` | `ContentShortLink` | 与「短链管理」同接口，**重复入口** |
| `DocumentPreviewEditor` | 无后端接口 | 纯前端 iframe 预览工具 |

**真正的发现是：菜单码与接口码是两套，粒度不同，而两者的依赖关系没有被记录在任何地方。**

这本身不是缺陷——导航粒度本就可以比访问控制细（一个 `DataCollections` 接口码，
对应「数据集合」「字典管理」两个菜单入口）。缺陷在于**授权时没有任何东西
提示这层依赖**，于是配出来的角色必然对不齐。真实数据佐证：

```
「运营」角色 23 个码 → 30 个菜单叶子里只看得见 17 个
  ❌ 有 ContentManagement(接口码) 却没有 AllArticles / CategoryManagement(菜单码)
     → 内容岗位能调接口，却看不见「全部文章」「分类管理」
  ❌ HelpPage 这种人人该有的也要手工授予，漏了就没有
  ⚠️ PartnerDataManagement 没有页面,但**不是**孤儿码——它是 partner-service 的活
     接口码(POST /biz/partner/admin/cache/refresh)。别按"没页面"就清掉
```

> 方向上是安全的（"能调接口但看不见菜单"，而不是反过来），
> 但**当前没有任何用户持有「运营」角色**，所以这 13 个不可见菜单还没被撞上。
> 一旦有人拿到这个角色就会立刻暴露。

#### 因此第二期的形状改为

不是"40 个码机械改名"，而是：

1. **把菜单码 → 接口码的依赖显式化**，记进码字典（授权界面据此提示/联动）
2. **删掉不该是码的**：下钻页（`ArticleCreate`/`ArticleEdit`/`DocumentEdit`/
   `DictionaryDataManagement`）、hidden 路由（`EmbedApp`/`FormFill`/`Setup`）、
   人人可见页（`Dashboard`/`HelpPage`/`UserProfile` → 改"登录即可见"）
3. ~~清理孤儿码~~ —— 复查后两个都不是坏码：`PartnerDataManagement` 是
   partner-service 的活接口码；`ShortToken` 与短链管理是同一控制器上的两个不同视图
4. 剩下的才是改名

**第 1 项是这一期真正的价值**——它解释了为什么现在的授权是乱的。

### 第三期会顺带修掉的四个已验证缺陷

它们现在都独立存在，不依赖注册制：

1. **顶层菜单泄漏** —— `filterMenus` 里 `children.some(c => c.isDynamicMenu || ...)`
   恒为真，父节点无条件通过第一层过滤，末尾又因为有 `path` 被留下。
   **实测确认**：用户无任何相关码时顶层仍显示且 path 完整。目前只是"菜单显示"泄漏
   （进页仍会 403），但注册制下顶层永远有 `embedUrl`，会从"碰巧没触发"变成"默认发生"
2. **`PermissionModal` 只读 `SYSTEM_ROUTES`** —— 动态服务的码授不出去；
   且勾任意静态项保存会**静默清掉**角色已有的动态码
3. ~~**`orderNum` 是死字段** —— `filterMenus` 完全没有 sort，菜单顺序=数组字面顺序~~
   **已修**：顺序固化进 `orderNum` 后启用稳定排序，动态项落 `DYNAMIC_ORDER_BASE`
   保留段。子应用菜单要按注册表的 `sortOrder`（平台裁决字段）落位，前提就是这个
4. **`config_center` 是替换不是合并** —— `children: dynamicDocMenus` 直接覆盖，
   谁给它加静态子菜单就会被静默冲掉

### 明确不做

CASL 作为平台判定地基。理由**不是**"以前没用过"，而是：条件规则的定义方必须懂领域
模型，而 L1 不认识 L2 的领域模型；且 ability 是对象，跨进程要序列化 + 子应用装引擎，
而 `codes: string[]` 通过 introspect 与 embed 握手天然传得过去。
子服务内部要用 CASL 判自己的数据范围，是它自己的选择。

> 现存那份 CASL 代码是**空转**的（后端 `@CheckPolicies` 零调用点、前端
> `ability.can` 零消费），且 `unified-auth.guard.ts` 里看起来像第三道防线。
> 清理它和选型是两件事，应单独做一次——混进重构就说不清 403 是删错了还是新模型的问题。

---

## 十、基础设施能力抽象（与主线并行的另一条支线）

和 §九 权限模型改造同性质：不在 `extract-order-service` 主线上，不阻塞主线，
但需要单独跟踪进度。完整分析、优先级排序、7 个 Spec 的路线图见
`docs/INFRASTRUCTURE_ABSTRACTION.md`；单个 Spec 的四件套在
`.kiro/specs/<name>/`（这条支线走 `.kiro/specs`，不是 `openspec`——两套机制
并存，互不混用，见该文档 §八开头的说明）。

**当前进度（2026-09-16）：Spec 1 `cache-provider-abstraction` 已完成（两轮），
Spec 2-7 均未启动。**

| Spec | 名称 | 状态 |
|---|---|---|
| 1 | `cache-provider-abstraction` | ✅ 已完成（含跨服务访问第二轮，见 `docs/history/TASKS_ARCHIVE_2026-08-to-09.md` 2026-09-16 条目） |
| 2 | `rate-limit-provider-abstraction` | ⬜ 未启动，依赖 Spec 1 |
| 3 | `realtime-broadcast-abstraction` | ⬜ 未启动，依赖 Spec 1 |
| 4 | `stateless-scaling-audit` | ⬜ 未启动 |
| 5 | `database-resilience-abstraction` | ⬜ 未启动，阻塞（数据库抽象目标待拍板） |
| 6 | `observability-provider-abstraction` | ⬜ 未启动 |
| 7 | `auth-provider-abstraction` | ⬜ 未启动，阻塞（auth 抽象目标待拍板） |

Spec 1 交付了什么、怎么用、隔离机制是什么，见 `docs/history/TASKS_ARCHIVE_2026-08-to-09.md`
当前状态一节的摘要，不在此重复；完整设计见
`.kiro/specs/cache-provider-abstraction/{requirements,design,tasks}.md`。

**独立待办（不是 7 个 Spec 之一，已记录暂不实施）**：服务注册表
`op_sys_service_registry` 目前 100% 数据库驱动，内置一方服务应改走
JSON/环境变量声明而非可写数据库行——完整说明见
`docs/INFRASTRUCTURE_ABSTRACTION.md` §十四。

## 十一、迷路时怎么重新定位

按顺序执行，三步之内一定能回到坐标系：

```bash
openspec list                      # 1. 活跃变更 + 真实任务进度(唯一可信进度源)
openspec show <change>             # 2. 单个变更的完整四件套
openspec list --specs              # 3. 已交付能力的规格基线
```

然后对照本文件 §二 的表格确认该变更属于哪个阶段、§四 的 DoD 确认怎么算完成。

**开工前的固定动作**：读该变更的 `design.md` 的 Risks / Open Questions 章节。
里面有几处是**故意留给实施者确认的**，不是遗漏（已知的两处：⑤ 的资料查询鉴权范围、
⑦ 的 ActivityService 字段覆盖）。

**已过期提醒（保留删除线以防有人还在按旧说法理解现状）**：~~`Caddyfile` 和
`docker-entrypoint.sh` 是化石，自 2026-01-01 `init project` 后从未改动，只认识
三个进程~~——这个说法已于 2026-09-05（`platform-gateway-topology`）修复，两个
文件当前已反映真实拓扑，可以作为现状参考，见 `ARCHITECTURE.md` §7。
