## 1. 先决：动作集合的事实源

> 本组原文写的是「决定要不要给 `permissions.registry.json` 加 actions」，
> 那是 OQ3 未定时的措辞。**OQ3 已于 2026-09-06 有答案：动作源是权限目录**
> （见 design.md）。registry.json 保持只管命名空间归属与资源登记——
> 给它再加一份 actions 会造出第二个会漂的字段，而 `purpose` 已经在
> registry.json 与 catalog 两处重复、且实测漂了 1 处（`platform:permission`）。

- [x] 1.1 ~~决定 OQ3~~ 已有答案：动作源 = 权限目录
      （`packages/platform-permissions` + 各子应用 manifest），
      `pnpm check:perm-sync` 保证它不落后于代码、也不腐烂
- [x] 1.2 ~~**确认目录覆盖全部三个命名空间**~~ 三个都齐了。
      `platform` 19 资源（`platform-permissions` 包）✅；
      **`partner-service` 3 资源 / 6 码**——声明写在
      `packages/partner-service/src/optimus-manifest.json` 的 `permissions` 段，
      `perm-sync` 新增 `kind: "manifest"` 形态零构建读它（CI 不必为读三个资源名
      去构建整个 NestJS 应用外加 Vite），四条反向验证都见红；
      **`demo-activity` 1 资源 / 1 码**（2026-09-07 补）。

      这条原先写的是「它是外部子应用，本仓库里没有可读的声明」，**那是错的**：
      它就在 `examples/demo-activity/`，是一个 36 行零依赖静态服务器 +
      一张 HTML，扮演外部团队（`registry.json` 里 owner 是 `(external)`，
      意思是本仓库不为它的动作集合背书）。给 `serve.mjs` 加一条
      `/.well-known/optimus-manifest` 路由 + 一份 manifest 就够了，
      不需要外部协作。已实测落库：`fp=b01a7709`、`manifest_version=1`、
      `manifest_error` 清空、修订历史一行。

      原先也写的是「2 码」，**同样是推断**。实际只有 `app:read` 一个动作：
      这个子应用**没有任何属于自己的后端接口**，页面上三个按钮打的都是平台的口
      （`/auth/introspect`、`/api/dictionary/...`），由 `platform:dictionary:read`
      / `:write` 把门。`demo-activity:app` 唯一的语义是「这个入口能不能被看见」，
      而可见性只有读一档——迁移前它是单个扁平菜单码 `DemoActivity`，也印证这点。

      **没有把 demo-activity 加进 `perm-sync` 的 CATALOGS**：它在本仓库没有端点，
      加进去 `app:read` 会被判成【多声明】永久报红，等于给自己造一条死信号。
      它的动作集合在运行期从 `service_registry.manifest` 读，这正是组 2
      要接的那条路径。
- [x] 1.3 ~~消除 `purpose` 的双写~~ `perm-sync` 新增【用途不一致】一类，
      以 registry.json 为事实源逐字比对。**实测抓到了真实存在的一处漂移**：
      `platform:permission` 在登记本里带「(只有 write;/perm 下的自省接口是
      @AllowNoPerm)」，目录里只剩前半句。已把目录改成与登记本一致，
      并反向验证（改坏登记本 → 报红）

## 2. 落码逻辑

> **前置已解除：`subapp-manifest-registration` 的 9.1 / 9.2 已落（2026-09-08）。**
> `GET /role/grantable-catalog` 现在给每个资源带 `actions: string[]`
> （platform 的来自 `PLATFORM_CATALOG`，子应用的来自
> `service_registry.manifest`），`getGrantableCodes()` 的返回值里也带着它。
> 真实环境验证过 23 条资源全部有 actions（19 platform + 4 子应用，含此前
> 完全没有页面、进不了授权界面的 `partner-service:cache` /
> `partner-service:external-task` / `demo-activity:app`）。
>
> **本组要做的架构改动**：`codesForLevel(resource, level)` 现在是纯函数，
> 只认 `(resource, level)`，不知道该资源有哪些动作——展开成具体码就需要
> 传入动作集合。有两种做法：
> 1. 改签名为 `codesForLevel(resource, level, actions)`，调用方（目前唯一是
>    `PermissionModal.jsx`）从 `getGrantableCodes()` 已经带回的 `entry.actions`
>    传入。改动小，但签名变了，`routes.grantable.test.js` 与
>    `PermissionModal.grantable.test.jsx` 里凡是直接调用 `codesForLevel` 的
>    地方都要跟着改。
> 2. 维护一份 `resource → actions` 的模块级缓存，`codesForLevel` 内部查表。
>    调用方不用改，但多一份隐式状态、且要处理"还没加载完就调用"的时序。
>
> 倾向方案 1（显式传参优于隐式状态，这条原则贯穿整个权限模型），下面按此写。

- [x] 2.1 ~~`codesForLevel` 从返回 `[ns:res:*]` 改为返回该资源的全部具体动作码~~
      签名改为 `codesForLevel(resource, level, actions = [])`。FULL 展开成
      `actions.map(a => resource:a)`；READ 只在 `actions` 含 `'read'` 时才产生
      码，否则 `[]`——不存在的能力没法被"只读"授予。
      **两个副作用是隐含在这个改动里的，不是分开设计的**：
      1. 只有 `write` 的资源（如 `platform:permission`、`partner-service:cache`）
         选"只读"和"不给"存下的结果相同（都是零码）——UI 目前没有为此单独
         禁用"只读"选项，留作后续再议
      2. 只有 `read` 的资源（如 `platform:activity`、`platform:order`）选
         "读写"退化成与"只读"相同的码——**这不是 bug，是应有的结果**：资源
         没有写动作，"读写"和"只读"就该是同一件事。旧实现选"读写"存
         `ns:res:*`，明天给它加一个 delete 动作，所有持 `:*` 的角色悄悄多
         一项没人批准的权限；新实现存"此刻实际存在的动作"，不会这样
- [x] 2.2 ~~`grantLevelOf` 保持不变~~ 确认无需改动：它用 `canAny`/`matches`，
      持有迁移前的 `ns:res:*` 时对 `:write` 的要求依然判真，迁移前后
      逻辑完全一致
- [x] 2.3 ~~现有往返测试会红~~ 三处红，全部逐条改对（不是改断言迁就实现）：
      - `codesForLevel('platform:content', FULL)` 的期望值从
        `['platform:content:*']` 改成 `['platform:content:read', '...write']`
      - "种子里的形态原样往返，不会被改写"整条删除重写——那是旧的、现在
        **错误**的不变量，缺口①的全部目的就是让存量通配在下次保存时被
        改写成具体动作码。新测试断言的是"改写后档位不变"（`platform:content`
        读写都有，档位原样往返；`platform:order` 只有 read，改写后
        `grantLevelOf` 只能读出 READ——这不是往返失败，是准确：这个资源
        从未有过 write 动作，`:*` 本就是一张空头支票）
      - `PermissionModal.grantable.test.jsx` 的"打开不改直接保存"那条：
        原断言直接比对字符串，被"读写档不再是笼统通配"这条新语义绊了一次
        （用 `partner-service:cache:*` 当 held，实际该资源只有 `write` 一个
        动作，保存后变成 `partner-service:cache:write`，字符串对不上但
        权限没变）。拆成两条：一条用**已是具体动作码**的 held 验证原样
        落回，另一条专门验证**迁移前通配形态**在保存后被改写、且改写后的
        码集合与请求量完全对应（没多也没少）
      **顺带发现并修的一个问题，比往返测试红更要紧**：
      `PermissionModal.jsx` 的 `lockedLevelsOf` 原来只查
      `codesForLevel(resource, level)[0]`——FULL 从前永远只有一个码
      （`ns:res:*`），取 `[0]` 没问题；现在 FULL 可能是 `[read, write]`
      两个码，只查第一个会漏掉第二个。`platform:role` 正是反面教材：
      只查 `platform:role:read` 永远查不到真正危险的
      `platform:role:write`（`PRIVILEGED_CAPABILITY_CODES` 里的那个），
      会让"读写"这一档被**错误解锁**——非超管本该被拦住却点得开。
      同时修了另一处：判断"是否已持有"从 `held.includes(code)` 精确字符串
      比对改成 `held.some(h => matches(h, code))`——原因同样是形态迁移：
      持有 `ns:res:*` 的角色，字符串上不包含展开出的 `ns:res:write`，
      精确比对会把"早就被通配覆盖的码"误判成"新授予"，让本该解锁的档位
      继续锁着。**两处都做了反向验证**：把实现改回旧的 `[0]` + 精确比对，
      `PermissionModal.locked.test.js` 里刚好有 2 条测试变红
      （"角色与权限这两个资源的读写档被锁"与"持有的是别的资源时照锁"）；
      恢复实现后全部转绿。
- [x] 2.4 ~~新增断言：新增一个动作后，"读写"档落码随之变化~~ 加了一条：
      同一个资源名，只是传入的 `actions` 数组不同，FULL 展开的码就跟着变——
      证明这是数据驱动的，不是哪里写死了资源名到动作的映射。
      **"已存的授权记录不变"不需要专门写测试**：`codesForLevel` 只在管理员
      点保存时被调用一次，没有任何代码路径会在 `actions` 集合变化时回头
      重写 `op_sys_role_menu` 里已经存在的行——这是系统结构决定的，不是
      靠某个检查去维持的不变量

## 3. 展开存量

- [x] 3.1 ~~先跑 `perm-snapshot.mjs --write` 冻结展开前的基线~~ 组2提交
      （`f7b1498`）时已经把当时的现状（含 `/role/grantable-catalog`
      新端点）写进 `scripts/__snapshots__/perm-baseline.json` 并提交；
      展开前用 `--check` 核实过一次，与当时刚提交的基线完全一致——
      这就是"展开前的基线"，不需要重复写一遍
- [x] 3.2 ~~写展开脚本~~ `scripts/expand-wildcard-grants.mjs`：
      动作集合读代码里的权威声明（`@optimus/platform-permissions` 源码 +
      `partner-service`/`demo-activity` 的 `optimus-manifest.json`），
      **不读** `service_registry.manifest` 运行期表——那是子应用自称的、
      可能滞后的一份，改写授权数据不能对着自陈述走。
      默认 dry-run 只打印计划；`--apply` 才真改，DELETE+INSERT 在同一个
      事务里，执行后立刻自检残留通配码是否为 0（非零则报错退出，
      不做"能展开多少展开多少"）。
      真实执行：42 行通配 → 71 行具体动作码（role 1 管理员 23→39，
      role 2 运营 19→32），自检残留为 0
- [x] 3.3 ~~`perm-snapshot.mjs --check`~~ 展开后重跑，7 个口径
      （管理员/运营/普通用户/匿名/C端token/service token/超管专属）
      逐条端点数与基线完全一致，零漂移——证明这次改写是语义等价替换
- [x] 3.4 ~~一致性测试仍全绿~~ optimus-api 357/357，optimus-ui 147/147
- [x] 3.5 ~~更新版本库中的新库种子~~ `optimus-minimal.sql` 与模块 seed SQL 已改为
      具体动作码；scratch 库从零导入结果为 71 条具体授权、0 条通配（管理员 39、
      运营 32），临时库已清理。

## 4. 收紧检查

- [x] 4.1 ~~决定 Open Question 2~~ 角色授予侧从 `validateGrant` 收紧到 `validate`，
      让通配彻底成为只存在于界面与判定的概念；服务身份 grants 保持独立语义
- [x] 4.2 ~~若收紧：验证它会报红~~ 临时把资源级通配写入 seed，检查器确实退出非零，
      恢复后正常通过
- [x] 4.3 ~~不要收紧服务目录的 grants~~ 角色 seed 使用 `validate`，服务身份 grants
      仍由信任模型单独处理，未被本检查误伤
- [x] 4.4 ~~运行时授予路径也必须收紧~~ `PUT /role/:id/perms` 对新增角色权限使用
      `validate`；资源级通配不构成提权但也不能写入 `op_sys_role_menu`，服务身份 grants
      不经过该端点。反向测试覆盖直接 API 写入旁路。

## 5. 验证

- [x] 5.1 ~~真实登录~~ 临时只读/读写账号通过真实 API 登录；两者 GET `/article` 均
      200，只读账号 DELETE 缺失文章为 403，读写账号通过权限门后得到业务层 400；
      验证账号与临时角色已清理
- [x] 5.2 ~~模拟"新增动作"~~ 以 `platform:content:delete` 作为未登记动作，当前
      角色具体授权均判定 DENIED；新增动作没有被存量角色继承

## 6. 文档

- [x] 6.1 ~~`PERMISSION_MODEL.html`~~ 已说明授权侧不再持久化通配，并区分 seed 与
      开发库状态
- [x] 6.2 ~~`PERMISSION_GUIDE.html`~~ 运营侧示例改为具体动作码；三档界面语义不变
- [x] 6.3 ~~更新 `permissions.registry.json` 顶部说明~~ 本期未向 registry 增加 actions，
      它继续只负责 namespace / resource 登记，因此无需追加字段；已核对说明与实现一致
