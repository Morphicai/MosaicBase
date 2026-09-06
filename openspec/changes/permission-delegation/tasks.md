## 0. 摸底（先量，别猜）

- [ ] 0.1 用同口径查一次**实例**的 `op_sys_role_menu` 与 `op_sys_user_role`：
      各角色持有的码、各角色的成员、成员的 `type`。种子数据只是参考
- [ ] 0.2 列出实例里所有 `type=1` 但持有全局/命名空间通配的账号
- [ ] 0.3 列出实例里所有 `type=1` 且同时持有 `platform:role:write` 与
      `platform:permission:write`（含能匹配上它们的通配）的账号
- [ ] 0.4 把 0.2 / 0.3 的结果交给超管裁决。**这一步不做就往下走，等于在一个
      已经有超管等价账号的系统上加锁**
- [ ] 0.5 记录改动前的可达性基线（`perm-snapshot --check` 当前值 154 / 131 / 0）

## 1. 层 1 · 可见性与成员关系解耦

- [x] 1.1 ~~`findList`~~ 已去掉分支。守卫已按类级 `@PermResource` + GET 判过
      `platform:role:read`，行级再过滤一遍是多余且有害的
- [x] 1.2 ~~删自绑~~ 已删。`create()` 现在只存角色本体
- [x] 1.3 ~~查依赖~~ 外部只有 `auth.service` 与 `user.service` 调 `findRoleIdsByUserId`
      （登录返回用），不依赖成员关系做可见性。前端角色页只列表不过滤
- [x] 1.4 ~~保留 leader~~ 未动。`findLeaderRoleIdsByUserId` 仍是死代码，留给 OQ1

## 2. 层 2 · 拆码：配权限 ≠ 改角色

- [x] 2.1 ~~新端点~~ `PUT /role/:id/perms` + 方法级 `@Perm`，覆盖式语义
- [x] 2.2 ~~DTO 去字段~~ 两个 DTO 都去掉了；`update()` 不再碰 `RoleMenuEntity`。
      新增 `UpdateRolePermsDto` 只做形态校验，语义判定在 service（要读操作者身份）
- [x] 2.3 ~~改目录~~ 比任务描述多一步：**`read` 被删掉了，只留 `write`**。
      没有任何端点要 `platform:permission:read`——「看某角色配了什么」是
      `GET /role/one/:id/perms`，归 `platform:role:read`。所以权限管理员的
      最小组合是 `platform:permission:write` + `platform:role:read`
- [x] 2.4 ~~perm-sync~~ 先红后绿，且**红得很准**：「多声明 permission:read」+
      「来源不符 permission:write 目录写 derived 代码是 explicit」两条，正是实际改动
- [x] 2.5 ~~基线~~ 红出的**正是**预判的那一条：`✗ 1:管理员 多了 PUT /role/:id/perms`，
      运营 131 不变、普通用户 0 不变，没有任何端点消失。核对后重写，
      新基线 155 / 131 / 0，diff 只有 +1 端点 / +1 码 / admin 列表 +1 行
- [x] 2.6 ~~前端~~ `RoleService.updateRoleMenus` 改指新端点；`create`/`update`
      不再发 `menuCodes`（前端本来就有独立的 updateRoleMenus，只是都 POST 到 `PUT /role`）

## 3. 层 3 · 自我排除

- [x] 3.1 ~~查询封装~~ **没放进权限包**——那是一次数据库查询，权限包是零依赖纯函数包，
      放进去要么带上 ORM 依赖、要么变成需要注入的空壳。改为各模块用自己已有的仓储：
      role 侧 `userRoleRepo.findOne`，user 侧私有的 `assertNotSelfEscalating`
- [x] 3.2 ~~S1~~ 已实现，抛 `ForbiddenException`（真 403，与守卫拒绝同形）
      而非 `ResultData.fail`（那是 HTTP 200 + 业务码，给校验失败用的）
- [x] 3.3 ~~S2~~ 两条路径都拦了，但**不是任务描述里那两条**：role 模块删掉自绑后
      已经没有成员写入端点了。实际的两条都在 user 模块——
      `POST /user/role/update`（createOrCancelUserRole）与 `PUT /user` 的 `roleIds`（覆盖式）
- [x] 3.4 ~~移出~~ 两条路径都验了：`cancel` 自己成功，`roleIds` 减少成功
- [x] 3.5 ~~超管豁免~~ S1/S2 各有一条超管断言

## 4. 层 4 · 提权类码不可传递

- [x] 4.1 ~~导出~~ `PRIVILEGED_CAPABILITY_CODES` + `isNamespaceWideGrant` /
      `grantsPrivilegedCapability` / `isNonDelegatable`，写死在包里
- [x] 4.2 ~~方向~~ 参数顺序已按此写。**反向验证做了**：故意写反后
      「覆盖到不可传递能力的码不可授予」这条变红（54→53 pass）
- [x] 4.3 ~~接线~~ 已接，命中即抛 403，且**一行都不写**
- [x] 4.4 ~~单测~~ 权限包 6 条 + role service 6 条（含 9 正常码混 1 越界那条）
- [ ] 4.5 前端授权界面同样按这份清单置灰，但**后端才是判据**——
      界面只是少让人白填一次

## 5. 落库前校验（permission-codes 的 MODIFIED）

- [x] 5.1 ~~校验~~ 已加。归属用**服务目录**（运行期事实源）而非
      `permissions.registry.json`（构建期清单，这个进程读不到）
- [x] 5.2 ~~整份不生效~~ 校验在事务外先跑完；断言同时检查「没写入」与「没删除」
- [x] 5.3 ~~停用~~ `list()` 返回全量（只有 `listEmbedEntries` 按 enabled 过滤），
      天然满足。已在 `grantableNamespaces` 注释里写明**不能换成过滤版本**——
      否则某服务一停用，管理员保存任何角色都会被一个他没改过的码拒掉

## 6. 审计

- [x] 6.1 ~~审计~~ `@OperationLog({action:"update_perms"})`。拦截器把
      `response.data` 存进 `afterData`，而 `updatePerms` 返回 `{roleId, before, after}`，
      所以改前改后都在日志里
- [x] 6.2 ~~读得出~~ 有单测钉住返回结构；落库那一环由拦截器既有逻辑保证

## 7. 盘点脚本

- [ ] 7.1 新增脚本：列出「`type != 0` 但持有等价超管权力」的账号，
      判据 = 持有全局/命名空间通配，或同时持有两种写权限
- [ ] 7.2 输出里说明每条为什么算超管等价（哪条回流路径）
- [ ] 7.3 决定它进不进 CI。倾向：不进——它查的是**实例数据**，
      CI 里没有实例；做成运维命令

## 8. 前端

- [ ] 8.1 授权入口从角色编辑弹窗拆出，对应新端点
- [ ] 8.2 角色列表页不再假设「我看到的都是我所属的」
- [ ] 8.3 无 `platform:permission:write` 时隐藏授权入口
- [ ] 8.4 回归两条既有测试：三档正确回填、「打开不改直接保存权限不变」
- [ ] 8.5 界面提示：同时持有 `permission:write` 与 `role:write` ≈ 超管等价

## 9. 反向验证（每条都要真的看见 403）

> 层 3/4 的判定在服务层，**不在可达性基线的覆盖范围内**。
> 基线只看端点集合，看不见「同一个端点对不同主体给出不同结果」。
> 所以下面每一条都必须用真实账号跑一遍，看见拒绝才算数。

- [ ] 9.1 **R3 那条一步提权**：普通管理员 `POST /role {menuCodes:["*"]}` → 被拒
      （层 2 已让这个字段不存在，层 4 兜底）
- [ ] 9.2 **R1**：改自己所属角色的权限 → 403；改不属于的角色 → 成功
- [ ] 9.3 **R2**：把自己加入「管理员」→ 403。**role 与 user 两条路径都要试**
- [ ] 9.4 **R5**：把 `platform:permission:write` 配给同事 → 403
- [ ] 9.5 **R6**：授予 `*` → 403；授予 `platform:*` → 403；
      授予 `platform:order:*` → 成功
- [ ] 9.6 **职责分离正向验证**：造一个只持 `platform:permission:write` +
      `platform:role:read` 的账号，确认他**能**把 `platform:order:read`
      配给运营，且他本人访问订单接口仍 403
- [ ] 9.7 混入验证：9 个正常码 + 1 个 `platform:*`，确认另外 9 个也没生效
- [ ] 9.8 超管不受约束：`type=0` 走一遍 9.2~9.5，全部成功
- [ ] 9.9 移出自己仍可行

## 10. 收口

- [ ] 10.1 `perm-snapshot --check` + `check:perm-codes` + `perm:sync --check` 全绿
- [ ] 10.2 `PERMISSION_MODEL.html`：补一节「谁可以授权给谁」，
      §00 图 3 现在只讲了两侧合法集不同，没讲授予者本身受什么约束
- [ ] 10.3 `PERMISSION_GUIDE.html`（面向运营）：说明权限管理员这个角色形态，
      以及为什么他看不到业务数据是正常的
- [ ] 10.4 `permissions.registry.json` 与 `platform-permissions` 里
      `platform:permission` 的 purpose 更新（2.3 已改，这里复核）
- [ ] 10.5 把 design OQ2（谁能创建第二个超管）落成结论或另开变更
