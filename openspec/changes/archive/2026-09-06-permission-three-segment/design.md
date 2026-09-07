# 设计：三段码迁移与判定收敛

## 这一期真正的风险

不是改不动，是**改完看起来是对的、实际悄悄变严或变松**。166 个端点、22 个码，
任何一处漏改都表现为"某个人某个操作忽然 403"，而且不会在开发环境暴露
（唯一的真实账号是超管，走 `*` 全通）。

所以整期的组织方式是：**先让"不变"可验证，再动手改**。

## D1：角色拿通配码，行为零变化

角色不拿具体动作，拿 `platform:content:*`。这条决定了整期的安全性：

```
platform:content:*  匹配  platform:content:read   ✓
platform:content:*  匹配  platform:content:write  ✓
```

于是"迁移做对了没有"可以化约成一个可判定的问题：
**同一个角色，迁移前后能访问的端点集合是否完全一致。**

这就是验收方式——不靠人眼扫 166 处 diff。

> 代价：本期不产生任何新的权限收紧。这是**故意的**。
> 收紧要在迁移之后单独做，那时每一条收紧都能被单独评审和回滚；
> 混在迁移里做，出问题时无从区分是"迁错了"还是"收紧了"。

## D2：action 用 HTTP 方法推导，不逐个决策

166 个端点逐一判断 read/write 是 166 次判断机会，也是 166 次出错机会，
而且没有任何机制能检查对错。改成规则 + 显式例外：

```
GET                     → read
POST/PUT/PATCH/DELETE   → write
例外(3 个,写死在迁移脚本里):
  POST /document/getAppResource        → read
  POST /document/getAppLatestResource  → read
  POST /document/getResById/:id        → read
```

**错的方向是偏严**：把读误判成写，后果是只读角色少一个功能，不会开口子。
反过来（写误判成读）才危险，而 GET 端点做写操作是明确的反模式，
真有的话属于该修的 bug，不该迁移来迁就。

> 例外清单怎么来的：扫非 GET 端点里名字像读操作的
> （`list|query|search|export|detail|...`），命中 4 个，人工核实后 3 个是真的，
> 第 4 个 `/user/status/change` 是正则匹到 `stat` 的误报。

## D2b：类声明**资源**，守卫推导**动作**

D2 说 action 按 HTTP 方法推导，但推导发生在**哪一步**是另一个决定。
数据决定了答案：**166 个端点里 145 个靠类级 `@Perm` 覆盖**，只有 21 个有方法级。

如果在迁移脚本里推导，就必须把类级 `@Perm` 展开成 145 个方法级装饰器——
一次巨大的 diff，145 次判断机会，而且此后每加一个接口都要记得写对动作。

改为在**运行时**推导：

```ts
@PermResource("platform:content")   // 类级:声明这个 controller 管哪个资源
class ArticleController {
    @Get("list")        // 守卫按 GET 推出 platform:content:read
    @Delete(":id")      // 按 DELETE 推出 platform:content:write
    @Perm("platform:document:read")   // 需要覆盖时,方法级仍然显式声明
}
```

- 类级 `@Perm("X")` → `@PermResource("ns:res")`，22 处
- 方法级 `@Perm("X")` → `@Perm("ns:res:action")`，21 处（含 3 个覆盖）

**要求侧仍然是具体码。** `@PermResource` 声明的是资源，守卫在请求时算出
`platform:content:read` 这样的具体码再去匹配——没有把通配带进"要求"那一侧。

代价：读 controller 时看不到具体要什么码，得知道这条推导规则。
换来的是**新接口不可能漏标动作**——GET 自动是 read，写方法自动是 write，
忘记写装饰器仍然 fail-closed（类上没有 `@PermResource` 就没有资源，直接拒）。

## D3：resource 段按业务资源命名，不照抄旧码

旧码是"功能模块名"（`ContentManagement`），新码的 resource 是"资源名"
（`content`）。差别在于：`ContentManagement` 无法再细分，`platform:content:read`
和 `platform:content:write` 是自然的下一步。

几处刻意的重命名：

| 旧 | 新 resource | 为什么 |
|---|---|---|
| `DataCollections` | `dictionary` | 它守的是 `/system/dictionary*`，"数据集合"是页面名不是资源名 |
| `ConfigCenter` | `contact` | 它守的是 `/m/contact`，与"配置中心"这个菜单名无关 |
| `PermUsers` / `PermRoles` | `user` / `role` | `Perm` 前缀是历史包袱，命名空间已经表达了归属 |
| `PartnerDataManagement` | `cache` | 它只守一个刷新积分缓存的接口，叫"数据管理"名不副实 |

## D4：`*` 从特判变成通配的特例

超管现在是**一条 if 分支**（前端 `App.js`、后端 `perm.service.ts` 各一处）。
迁移后 `*` 是合法的通配授予码，`matches("*", anything)` 天然为真，
两处特判可以删掉——判定路径少一条分支，也少一个"两边行为可能不一致"的位置。

**但 `type === 0 → ['*']` 这一步保留。** 那是"谁是超管"的判定，属于身份，
不是权限匹配。本期只统一"拿到码之后怎么判"，不动"码从哪来"。

## D5：静态检查钉住"不许再出现扁平码"

迁移完成后加一条检查（沿用 `scripts/check-sdk-usage.mjs` 那套）：
`@Perm("...")` 和 `requires: [...]` 里的值必须能通过
`@optimus/permission` 的 `validate()`。

没有这条，下一个新接口大概率又写成扁平码——而且照样能跑（守卫里
`perms.includes(code)` 对任何字符串都工作），直到某天发现它不受通配管辖。

## 实施顺序

顺序不是随意的，每一步都要能独立验证：

```
1. 冻结基线   跑一份"每个角色 × 每个端点"的可达性快照,存成夹具
2. 迁后端     @Perm 全改三段码 + 单测
3. 迁前端     requires + registry.perm_code
4. 迁数据     种子 SQL + dev 库
5. 比基线     重新生成快照,与第 1 步逐条比对 —— 必须完全一致
6. 接包       三处判定换成 @optimus/permission
7. 再比基线   换判定引擎后仍必须与第 1 步一致
8. 加检查     静态检查 + 只读角色可表达的测试
```

第 1 步和第 5/7 步是这期的核心。**没有基线就没有验收**，
只能靠"看起来没坏"，那在 166 个端点的规模上不成立。

## Open Questions

- `DemoActivity` 是外部团队的示例应用，代码不在本仓库。它的 permCode 改成
  `demo-activity:app:*` 后，对方的 introspect 校验是否需要同步改？
  倾向：服务目录的 permCode 只用于**菜单可见性**（平台侧判定），
  子应用内部怎么判是它自己的事，不需要同步。实施时确认一次。
- 迁移后 `op_sys_role_menu.permission_code` 是 `varchar(255)`，够长；
  但 `op_sys_service_registry.perm_code` 是 `varchar(50)`，
  `partner-service:external-task:*` 是 31 字符，够用但余量不大。是否加宽到 100？
