# 设计：谁可以把权限授予谁

## 先把威胁说清楚：要拦的是回流，不是授予

「授予了一个我自己没有的权限」本身**无害**——那正是权限管理员的日常。
有害的是**授出去的权力能绕回到自己身上**。所以先穷举回流路径，再逐条设计拦法。

| # | 回流路径 | 今天可行吗 |
|---|---|---|
| R1 | 直接给自己所属的角色加码 | ✅ `PUT /role` 无任何检查 |
| R2 | 把自己加入一个高权角色 | ✅ `POST /user/role/update` |
| R3 | 新建一个高权角色，再把自己加进去 | ✅ **一步完成**——`create()` 自动自绑 |
| R4 | 把自己的 `type` 改成 0 | ❌ 已修（`538432f`） |
| R5 | 给同事配上「配权限」的能力，再请他改我的角色 | ✅ 无任何检查 |
| R6 | 直接授予 `*` | ✅ `validateGrant("*") === true` |

R3 是最短的一条，一个请求：

```
POST /role  { "name":"x", "menuCodes":["*"] }
```

`matches("*", 任意码) === true`，而 `optimus-api` 零个 `@RequireSuperAdmin` 端点，
所以拿到 `*` 与 `type=0` 的可达端点集合完全一致。

## 为什么不用「只能授予自己已有的权限」

这条规则拦得住 R1/R3/R6，拦不住 R5，而且代价是把职责分离整个废掉：

```
权限管理员要能配 platform:order:write
  → 按此规则，他自己必须先持有 platform:order:write
  → 他要能配所有资源，就必须持有所有资源
  → 他成了超管等价体
```

为了防提权而造出一个最高权限账号，方向是反的。

它还有个隐性代价：**规则的语义随权限模型漂移**。今天「我有 `platform:content:*`」
能授出 read 和 write；哪天加一个 `platform:content:delete`，同一条授权语句
的含义就变了。判定依赖「我持有什么」，就继承了通配码的全部歧义
（这正是 `permission-model-gaps` 缺口 ① 在处理的问题）。

## 四层，与回流路径的对应

| 层 | 内容 | 拦住 |
|---|---|---|
| 1 | 可见性与成员关系解耦，删自绑 | R3 |
| 2 | 拆码：配权限 ≠ 改角色 | 分离能力，为 3/4 提供着力点 |
| 3 | 自我排除：不能改自己所属角色的权限、不能把自己加入角色 | R1、R2 |
| 4 | 提权类码不可传递 | R5、R6 |

层 3 与层 4 都**不看主体持有什么码**：层 3 只看「主体与对象的关系」，
层 4 只看「被授予的码是什么」。两者都不会随权限模型演化而失效。

## 层 1：可见性为什么必须先改

`findList`（`role.service.ts:143-158`）对非超管只返回**他所属的角色**：

```sql
LEFT JOIN op_sys_user_role sur ON sur.role_id = sr.id
WHERE sur.user_id = :userId
```

于是「建了角色却看不见」，于是有了自绑补丁，于是有了 R3。

改法：**持 `platform:role:read` 即可看到全部角色**。能看不等于能改——
改由 `platform:role:write` / `platform:permission:write` 分别管，层 3 再兜一道。

改完之后自绑就没有存在理由，删掉；「非超管永远不能把自己加入任何角色」
才成为一条守得住的规则。

> `op_sys_role_leader`（角色负责人）现在是**纯展示**：写入/读取都只在
> role 模块内部，`findLeaderRoleIdsByUserId` 是死代码，没有任何授权语义。
> 它本可以做成更细的「我能管哪几个角色」，见 Open Question 1。

## 层 2：拆端点，不是按字段分叉

`PUT /role` 现在一个 `platform:role:write` 管了名称、备注、**和权限清单**。

两种拆法：

**A. 同一个端点，按 `dto.menuCodes` 是否存在决定要求哪个码**
- ❌ 守卫拿不到 body，判定得下沉进 service，绕开 `@Perm`/`@PermResource` 那套声明
- ❌ 可达性基线是按「端点 → 所需码」建的，一个端点两个码它表达不了
- ❌ 下一个人给 DTO 加字段时很容易破坏这个分叉

**B. 拆成两个端点**（选这个）

| 端点 | 码 |
|---|---|
| `POST /role`、`PUT /role`、`DELETE /role/:id`、成员与负责人 | `platform:role:write` |
| **新增** `PUT /role/:id/perms` | `platform:permission:write` |

`CreateRoleDto` / `UpdateRoleDto` 去掉 `menuCodes`——建角色建出来就是空角色，
权限单独配。一个端点一个码，守卫层就能判完，基线也表达得了。

**这一步零迁移成本**：种子里 role 1 已持有 `platform:permission:*`，
role 2 两者都没有。拆完管理员照旧能配、运营照旧不能碰。

## 层 3：自我排除

非超管：

- **S1** 不能修改自己所属任一角色的权限码
- **S2** 不能把自己加入任何角色（移出无害，加入才有害）

S2 的实施面不止 role 模块——`POST /user/role/update` 是另一条同样能改
`op_sys_user_role` 的路径，必须一起拦，否则这条规则只是看起来存在。

超管不受此约束：`type=0` 已经是 `['*']`，对他谈提权没有意义。

## 层 4：提权类码不可传递

只有 S1/S2 不够。R5：我给同事 X 配上 `platform:permission:write`，
再请 X 来改我的角色——S1 拦不住 X（X 不属于我的角色）。

所以非超管**不得授予**下列码，给谁都不行：

- 全局与命名空间通配：`*`、`platform:*`、任意 `ns:*`
- `platform:permission:write`（及能匹配上它的任何形式）
- `platform:role:write`（同上）

判定直接复用判定核心，不新写匹配逻辑：

```ts
const NON_DELEGATABLE = ["*", "platform:permission:write", "platform:role:write"];

// 把待授予的码放在**持有侧**：
//   matches("*",                      "platform:permission:write") → true   拦
//   matches("platform:permission:*",  "platform:permission:write") → true   拦
//   matches("platform:order:write",   "platform:permission:write") → false  放行
const nonDelegatable = (code) => NON_DELEGATABLE.some((f) => matches(code, f));
```

方向很容易搞反：这里问的是「这个码能覆盖到提权能力吗」，
所以待授予的码在 `matches` 的第一个参数位。写反了会变成
「只拦精确等于这三个串的码」，`platform:*` 就漏过去了。

清单应当由 `@optimus/permission` 导出，避免 api 与 ui 各写一份——
两份清单不同步时，界面看着拦住了，接口没拦。

### 必须写进文档的一条

**同时持有 `platform:permission:write` 与 `platform:role:write` ≈ 超管等价**
（能造高权角色再把自己加进去）。层 4 保证非超管无法把这个组合发出去，
但超管手动配是可以的，授权界面应当在这种组合上给出提示。

层 4 只管**新的**授予，不回收存量。实例里若已存在 `type=1` 且同时持有两者的账号，
它今天就是超管等价——需要盘点脚本列出来交给超管裁决。

## 判定放在哪一层

**服务层**，不是守卫层。

守卫回答的是「你能不能进这个门」（端点 → 所需码），层 3/4 回答的是
「这次写入的内容允不允许」（body 里的码 + 主体与对象的关系）。后者依赖请求体，
守卫看不到，硬塞进去会把两种性质不同的判定混在一起。

代价是它不在可达性基线的覆盖范围内——基线只看端点集合。所以层 3/4 的每条规则
都必须有自己的反向验证：**故意用普通管理员账号走一遍，看见 403 才算数**。

## Open Questions

1. **`op_sys_role_leader` 要不要变成真的授权机制？**
   现在是死代码。如果做成「只能配置我负责的角色」，粒度比「持 `platform:role:read`
   就能看全部」细得多，也更贴近真实组织。
   倾向：本期不做——它会引入一套新的归属判定，而层 1~4 不依赖它。
   但本期**不要删**这张表，给它留位置。

2. ~~**超管账号可以有多个，谁能创建第二个超管？**~~ **已结（见 tasks 10.5）**。
   开了 `PUT /user/:id/super-admin` + `@RequireSuperAdmin`；DTO 只有一个布尔
   `isSuperAdmin`，**故意不收 `type`**——`type` 是权力字段，不该由请求体里的数值
   决定。带最后一个超管保护（只数 `isDeleted: NO`）。
   写这段时的那句「optimus-api 现在一个 `@RequireSuperAdmin` 都没有」已不成立：
   现在 optimus-api 有 1 个、partner-service 有 4 个。
   而正是这一步逼出了扫描器不认 `@RequireSuperAdmin` 的洞——基线曾谎称
   管理员和运营能进 partner-service 的两个清库端点。

3. **删自绑之后，非超管建的角色由谁维护？**
   改成「持 `platform:role:read` 看全部」之后不存在孤儿角色。
   但如果将来采纳 OQ1 的负责人机制，建角色时是否应自动把创建者设为**负责人**
   （而非成员）？负责人不带权限，所以不构成回流。

4. **层 4 的清单要不要可配置？**
   写死在代码里最安全（改它需要发版 + review），做成配置项则更灵活但多一个攻击面。
   倾向：写死。这类清单的变更频率极低，而「能改这份清单的人」本身就是新的提权入口。
