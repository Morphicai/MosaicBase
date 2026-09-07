## 0. 摸底（先量，别猜）

- [x] 0.1 ~~查实例~~ 3 角色 / 3 账号。**码集合与种子一致**（管理员 23 / 运营 19 /
      普通用户 0），且层 2 的前提在实例上也成立：管理员持 `platform:permission:*`
      与 `platform:role:*`，运营两者皆无 —— 所以拆码在实例上同样零 access 变化。
      成员：`admin`(type=0) 在管理员；`healthcheck`(type=1) 在普通用户（0 码）；
      `permtest_lowpriv`(type=1) 在**管理员**，但已软删
- [x] 0.2 ~~通配~~ **零条**。实例里 42 条授权全是资源级 `ns:res:*`，
      没有 `*` 也没有 `ns:*`（用 REGEXP 直接查过，结果为空）
- [x] 0.3 ~~两种写权限~~ **1 条，但已软删**：`permtest_lowpriv`（id=3，
      2026-08-24 建、当天删，`full_name` 是「权限验证账号」）躺在**管理员**角色里，
      经 `platform:permission:*` + `platform:role:*` 覆盖两种写能力。
      在用的账号里 **0 条**
- [x] 0.4 ~~裁决~~ **已处理：从「管理员」角色移出，账号本身不动**（2026-09-07，dev 库）。
      选这个而不是硬删：真实风险是「一条 UPDATE 复活一个等价超管」，
      移出绑定后即使复活也是无权账号，风险清零；硬删不可逆，换不来额外安全，
      还会抹掉「测试账号建过又清掉」的痕迹。
      执行的是一行 SQL（没有 admin 凭据，走接口就得改在用超管的密码，
      副作用比删一行绑定大）：
      `DELETE FROM op_sys_user_role WHERE user_id='3' AND role_id='1';`
      **逆操作**：`INSERT INTO op_sys_user_role (user_id, role_id) VALUES ('3','1');`
      核对过只影响目标绑定（总数 3→2，`admin`/`healthcheck` 未动）。
      `pnpm perm:audit` 复跑：**0 个等价超管，软删的那个也不再算潜在项**。
      顺带实证了 `is_deleted` 枚举是反的（`UserDeleted { NO=1, YES=0 }`）——
      在用超管 `admin` 是 `is_deleted=1`，按直觉读会认错人
- [x] 0.5 ~~基线~~ 从 git 取回改动前的那份（`485bbad~1`）：
      counts `{total:257, admin:154, codes:37}`，access 154 / 131 / 0。
      改动后 155 / 131 / 0，差异只有新增端点那一条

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
- [x] 4.5 ~~置灰~~ `lockedLevelsOf` 与后端读同一份清单（`isNonDelegatable`）。
      **已持有的档位不锁**——规则是「不得*授予*」，锁了非超管连「打开不改直接保存」
      都做不到。「全给读写」也跳过锁住的项，别制造一个必然 403 的提交。
      反向验证：去掉 held 判断 → 1 红；对非超管也不锁 → 2 红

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

- [x] 7.1 ~~盘点脚本~~ `scripts/perm-audit-superadmin-equivalent.mjs`，
      `pnpm perm:audit`。判定复用权限包（在脚本里重写正则迟早与实际判定分叉，
      那时它只会给出让人放心的假阴性）。另有 `--from-sql` 离线模式
- [x] 7.2 ~~说明原因~~ 逐条给出。离线跑种子数据的实际结果：
      **「管理员」角色同时持有 `platform:permission:*` 与 `platform:role:*`，
      判为等价超管**——正是 design 预判的那条。阴性也验了：只读角色不报，
      而**意图中的权限管理员形态（`permission:*` + `role:read`）不报**
- [x] 7.3 ~~不进 CI~~ 已定：运维命令。**退出码恒为 0**，就是为了不诱使人接进 CI——
      CI 里没有实例数据，接进去只会得到一个永远绿的摆设

## 8. 前端

- [x] 8.1 ~~入口~~ 本来就是独立的（`handlePermission` → `PermissionModal`，
      `RoleService.updateRoleMenus` 也早就是单独方法，只是都 POST 到 `PUT /role`）。
      这一步实际只是把 URL 改到新端点
- [x] 8.2 ~~列表页~~ 逐行看过：ProTable 直接渲染接口返回，没有这个假设
- [x] 8.3 ~~按钮级判定~~ **做了，先前的不做理由是错的**。原判断是「得新引一个模式」，
      实际上模式早就在：`PermissionManager.js` 导出 `globalPermissionManager`，
      `App.js:77` 在 `setRoutes` 之前就喂好了数据——它只是**从来没有调用方**
      （文件自己的注释写着这句）。所以接上按钮级只是把 `usePerm(code)` 补出来，
      不是引入新模式。
      顺手清掉两个坏的：`useRoutePermission` 调的 `canAccessRoute` 早被删掉了，
      调用即抛；`useButtonPermissions` 是「已移除」时期的空壳。两者都无调用方。
      **只铺了角色管理页四颗按钮**（权限→`permission:write`，
      增删改→`role:write`），其余页面仍是缺口，已记进 PERMISSION_MODEL 图 6 ⑧。
      选「灰 + tooltip」而非隐藏：一行里按钮全没了像数据坏了。
      测试 13 条（`usePerm.test.jsx` 8 + `role/index.perm.test.jsx` 5），
      三次反向验证都红在预期位置：改成 `includes` → 通配那 3 条红；
      两个码接反 → 2 红；去掉 `disabled` → 4 红
- [x] 8.4 ~~回归~~ optimus-ui 全套 89 条全绿（10 suites），含那两条往返测试。
      **是它们逼出了一处真设计缺陷**：角色若已持有 `platform:role:*`，
      非超管「打开不改直接保存」会被拒——于是把三道校验都改成只作用于新增的码
- [x] 8.5 ~~提示~~ 已加。这条只会对超管出现（非超管配不出这个组合，
      那两个码本身就被锁了）——而他正是唯一能做这个决定的人

## 9. 反向验证（每条都要真的看见 403）

> 层 3/4 的判定在服务层，**不在可达性基线的覆盖范围内**。
> 基线只看端点集合，看不见「同一个端点对不同主体给出不同结果」。
> 所以下面每一条都必须用真实账号跑一遍，看见拒绝才算数。
>
> 已做成脚本：`node scripts/verify-permission-delegation.mjs`，**25 条全绿**。
> 它自己造 fixture（3 角色 + 4 账号，含一个临时超管）、自己清理，不碰现有账号，
> 密码随机且只在内存里。
>
> 跑通过程踩到两个坑，都写进脚本注释了：
> 1. **`accessToken` 的值自带 `Bearer ` 前缀**。再拼一次得到 `Bearer Bearer eyJ...`，
>    而 `verifyToken` 里有 `.replace("Bearer ", "")` 所以验签照样过，只有随后的
>    `jwtService.decode` 返回 null——报「Invalid token payload」，看着像权限不对，
>    实际认证阶段就没过。第一次跑 25 条里 23 条一起 401
> 2. **断言之间会互相污染**。第一版让「把别人加进角色」拿 permadmin 当靶子，
>    他因此成了目标角色的成员，后面 4 条被自我排除拦掉，读起来像功能坏了。
>    更糟的是反向：`附加c` 期望 403 也真的收到 403，但那是自我排除的 403、
>    不是不可传递的 403——**因为错误的原因通过了**。已改成每阶段 `resetFixture()`，
>    而不是把用例排成一个恰好跑得通的顺序

- [x] 9.1 ~~R3~~ 真账号验过：`menuCodes` 被忽略、建出来是空角色；创建者没被自动自绑
- [x] 9.2 ~~R1~~ 403 / 200 都如期
- [x] 9.3 ~~R2~~ 两条路径都 403（`POST /user/role/update` 与 `PUT /user` 的 roleIds）；
      把别人加进角色仍 200
- [x] 9.4 ~~R5~~ `permission:write` / `permission:*` / `role:write` 三种形态全 403，库未变
- [x] 9.5 ~~R6~~ `*` 403、`platform:*` 403、`platform:order:*` 200
- [x] 9.6 ~~职责分离~~ **这条是整个变更的目的，真账号验过了**：只持
      `platform:permission:*` + `platform:role:read` 的账号能把 `platform:order:read`
      配给别的角色（200），而他自己 `GET /admin/order/list` 仍 403。
      顺带验了他看得到自己不属于的角色（可见性已与成员关系解耦）
- [x] 9.7 ~~混入~~ 403 且库里一条都没变
- [x] 9.8 ~~超管豁免~~ 授 `*`、授两种写能力、改自己所属角色、把自己加进角色，四条全 200
- [x] 9.9 ~~移出自己~~ 200

## 10. 收口

- [x] 10.1 ~~三件全绿~~ 基线 155/131/0、check-perm-codes、perm-sync 均通过
- [x] 10.2 ~~补图~~ §00 新增**图 5「谁可以授权给谁」**（原图 5 顺延为图 6），
      图 4 加「规则五 · 授权不可回流」。含四层与回流路径的对应、
      「为什么不是只能授予自己已有的」、以及等价超管组合的提醒。
      顺手把缺口 ⑥「授权变更无审计」从「排队」移到「已建成」。
      交叉引用（导航 lead、§00 导读、§16）都跟着改了；HTML 标签闭合已校验
- [x] 10.3 ~~运营文档~~ §03 加「有几档是灰的，点不了」+「你自己不需要拥有某个权限，
      也能把它配给别人」+「两件你做不到的事（不是 bug）」。
      §06 那条「一把钥匙暂时配不了」已过时，改写成正面能力
      （见 10.6——写这段时才发现它真的配不了）
- [x] 10.4 ~~复核 purpose~~ 两处都指向「给角色配置权限码」，
      registry 的 owners 补上了 `role.controller.ts`（它现在也声明这个资源）
- [x] 10.5 ~~创建第二个超管~~ **已开接口**：`PUT /user/:id/super-admin` +
      `@RequireSuperAdmin`。DTO 只有一个布尔 `isSuperAdmin`，**故意没有 `type` 字段**——
      `type` 是权力字段，不该由请求体里的数值决定（那正是已修的那条免鉴权提权）。
      带最后一个超管保护（只数 `isDeleted: NO`，不然软删的账号会被算进去，
      把自己降级后没人能升回来）。
      这一步逼出了一个真基线缺陷：两个扫描器都不认 `@RequireSuperAdmin`，
      于是 `partner-admin.controller.ts` 的 `clear-data` / `clear-all-data`
      被类级 `@PermResource` 推导成 `partner-service:partner:write`,
      基线**谎称管理员和运营能进这两个清库端点**，而删掉 `@RequireSuperAdmin()`
      也不会变红。两个扫描器都已教会，新增 `superadmin` 一类，
      基线从 155/131/0 修正为 153/129/0
- [x] 10.6 ~~补上「权限管理员在界面上配不出来」~~ **写运营文档时发现的真缺口**：
      `getGrantableCodes()` 只覆盖**有页面的资源**，而 `platform:permission` 没有页面,
      于是它根本不在授权清单里——本变更的核心能力（权限管理员）只能靠改库产生。
      已在 `routes.js` 加 `PAGELESS_RESOURCES` 过渡措施 + 一条断言钉住。
      真正的解法是后端按权限目录返回汇总清单，即
      `subapp-manifest-registration` 的 9.1
