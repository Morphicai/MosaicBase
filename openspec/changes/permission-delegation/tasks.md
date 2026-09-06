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

- [ ] 1.1 `role.service.ts` 的 `findList` 去掉按 `sur.user_id` 过滤的分支，
      改为持 `platform:role:read` 即返回全部角色。保留 leaders 的 join（展示用）
- [ ] 1.2 删除 `create()` 里「非超管自动自绑」那段（`role.service.ts:47-51`）
- [ ] 1.3 确认没有别处依赖「创建者一定是成员」这个隐含前提
      （`findRoleIdsByUserId` 用在登录返回，不受影响；确认前端角色页也不依赖）
- [ ] 1.4 **不要删** `op_sys_role_leader` 与 `RoleLeaderEntity`——见 design OQ1

## 2. 层 2 · 拆码：配权限 ≠ 改角色

- [ ] 2.1 新增 `PUT /role/:id/perms`，方法级 `@Perm("platform:permission:write")`
- [ ] 2.2 `CreateRoleDto` / `UpdateRoleDto` 去掉 `menuCodes`；
      `create()` 建出空角色，`update()` 不再碰 `RoleMenuEntity`
- [ ] 2.3 `platform-permissions` 里 `permission` 资源的两个动作从 `derived`
      改成 `explicit`（现在真的有端点显式要它了），purpose 改掉「休眠」的说法
- [ ] 2.4 跑 `perm-sync --check`：`platform:permission` 应从休眠列表里消失
- [ ] 2.5 跑 `perm-snapshot --check`：**它会红，而且应该红**。
      基线的 `access` 是「每个角色能访问哪些端点」，新增一个端点就会改变它。
      唯一允许的差异是：**管理员 +1 条 `PUT /role/:id/perms`（因为它持有
      `platform:permission:*`），运营 0 变化，且没有任何端点从任何角色的
      集合里消失**。逐条核对这个 diff 之后再 `perm-snapshot.mjs --write`——
      「反正会红，直接重写基线」是这套机制唯一的失效方式
- [ ] 2.6 前端配权限的调用改指向新端点

## 3. 层 3 · 自我排除

- [ ] 3.1 在权限包里加一个「主体是否属于该角色」的查询封装，
      避免 role / user 两个模块各写一遍
- [ ] 3.2 **S1**：`PUT /role/:id/perms` 里，非超管且属于目标角色 → 403
- [ ] 3.3 **S2**：角色成员的写入路径拦「把自己加进去」。
      **两处都要改**：role 模块的成员端点，与 `POST /user/role/update`
- [ ] 3.4 移出自己仍然允许（移出不扩大权力），确认没被 3.3 误伤
- [ ] 3.5 `type=0` 全程不受 S1/S2 约束

## 4. 层 4 · 提权类码不可传递

- [ ] 4.1 在 `@optimus/permission` 导出禁授清单与判定函数。
      **清单写死在代码里**，不做成配置（design OQ4）
- [ ] 4.2 判定用 `matches(待授予码, 禁授项)`——待授予的码在**持有侧**。
      写反了 `platform:*` 会漏过去
- [ ] 4.3 接进 `PUT /role/:id/perms`：非超管授予命中清单 → 整份拒绝
- [ ] 4.4 单测钉住方向：`*` / `platform:*` / `platform:permission:*` 拦，
      `platform:order:*` 放行
- [ ] 4.5 前端授权界面同样按这份清单置灰，但**后端才是判据**——
      界面只是少让人白填一次

## 5. 落库前校验（permission-codes 的 MODIFIED）

- [ ] 5.1 `PUT /role/:id/perms` 里每个码过 `validateGrant` + `belongsTo`
- [ ] 5.2 任一不通过 → 整份不生效，且错误信息指出是哪个码
- [ ] 5.3 已停用服务的码不因停用被拒（停用是运维状态，不是授权决定）

## 6. 审计

- [ ] 6.1 权限变更走 `@OperationLog`，记录操作者、目标角色、**改前改后的码集合**
- [ ] 6.2 确认日志里读得出改前 `[a,b]` 改后 `[a,c]`，而不只是「更新了角色 X」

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
