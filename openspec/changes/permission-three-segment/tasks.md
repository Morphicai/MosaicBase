## 1. 冻结基线（动手改之前必须先做）

- [x] 1.1 写 `scripts/perm-snapshot.mjs`：扫全部 controller，产出
      「端点 → 所需码」+「角色 → 可访问端点集合」的快照
- [x] 1.2 生成基线存进仓库（`scripts/__snapshots__/perm-baseline.json`）
- [x] 1.3 **确认基线是有判别力的**：手工把某个 `@Perm` 改一个字，
      快照必须变。不变说明脚本没扫到那处，后面的比对全是假的

## 2. 迁后端（166 个端点 / 22 个码）

- [x] 2.1 写迁移脚本（一次性，跑完即删）：按 proposal 的映射表改 `@Perm`，
      action 用 HTTP 方法推导
- [x] 2.2 3 个例外显式覆盖：`POST /document/getAppResource`、
      `getAppLatestResource`、`getResById/:id` → `:read`
- [x] 2.3 optimus-api 208 个测试通过
- [x] 2.4 partner-service 测试通过
- [x] 2.5 人工扫一遍 diff——脚本改的地方全部过目，不是抽查

## 3. 迁前端与服务目录

- [x] 3.1 `SYSTEM_ROUTES` 的 28 处 `requires` 改三段码。
      **进页面声明 `:read` 而不是通配**——进去看看不该要求写权限
- [x] 3.2 `op_sys_service_registry.perm_code` 的值改三段码
- [x] 3.3 确认 `perm_code` 列宽够用（`varchar(50)`，最长的是
      `partner-service:external-task:*` 31 字符）；不够就加宽

## 4. 迁数据

- [x] 4.1 种子 SQL 的 `op_sys_role_menu` 全部改成**通配码**
      （`platform:content:*`），保证行为不变
- [x] 4.2 dev 库一次性 UPDATE（脚本 + 先备份）
      → `packages/optimus-api/db/perm_three_segment_20260906.sql`，事务内执行，
        末尾自检"是否还有不含冒号的码"（返回空）。执行后 42 条授权与种子完全一致
- [x] 4.3 全新库跑一遍种子，与解析器比对一致

## 5. 比基线（第一次）

- [x] 5.1 重新生成快照，与 1.2 的基线**逐条比对，必须完全一致**
- [x] 5.2 二期那套一致性断言仍全绿
- [x] 5.3 不一致的地方逐个查清原因，不允许"大概是对的"

## 6. 接入 `@optimus/permission`

- [x] 6.1 optimus-api `UnifiedAuthGuard` 改用 `matches`
- [x] 6.2 partner-service `IntrospectAuthGuard` 改用 `matches`
- [x] 6.3 optimus-ui `canAny` / `canAccessRoute` 改为委托包里的实现
- [x] 6.4 删掉两处超管特判（`matches("*", x)` 天然为真）；
      **保留 `type === 0 → ['*']`**——那是身份判定不是权限匹配
- [x] 6.5 `packages/permission` 加进三个包的依赖，lockfile 按 CLAUDE.md
      的方式手工补 importers 段再 `--frozen-lockfile` 校验

## 7. 比基线（第二次）

- [x] 7.1 换判定引擎后重新生成快照，仍必须与 1.2 一致
- [x] 7.2 全量测试：permission / optimus-api / optimus-ui /
      platform-client / server-sdk / partner-service

## 8. 钉住

- [x] 8.1 静态检查：`@Perm` 与 `requires` 的值必须通过 `validate()`，
      进 CI（沿用 `scripts/check-sdk-usage.mjs` 那套）
- [x] 8.2 **验证这条检查有判别力**：故意写一个扁平码，CI 必须红
- [x] 8.3 加测试证明只读角色可表达：只给 `platform:content:read`，
      列表接口通、写接口 403
- [x] 8.4 真实登录验证一遍（沿用二期 5.4 的做法，验完删账号）
      → 建了两个临时账号对照：`devops`(运营，19 个通配码) 与
        `readonlycheck`(仅 `platform:content:read`)。验完已删，角色 90 也已删。
      - 接口层：只读账号 GET 200 / DELETE 403；读写账号同一个 DELETE 不被拒
        （落到 404 = 文章不存在，已过守卫）。不持有的 user/role/form 一律 403
      - 菜单层：只读账号只看得见 工作台、使用说明（public）+ 文章管理下的
        分类管理/全部文章/新闻管理/活动管理，其余一个不露
      - 路由层：`#/sys/role` → 「无权限访问，需要 platform:role:read」；
        不存在的路径 → 404。两者区分正确
      - 授权界面：运营角色 20 个资源，17 档"读写"、3 档"不给"
        （platform:form/role/user，正是它比管理员少的那三个）；
        无页面的 partner-service:cache:* 与 :external-task:* 走"原样保留"提示

## 9. 文档

- [x] 9.1 `PERMISSION_MODEL.html`：三期标为已完成，补 action 段的说明
- [x] 9.2 `PERMISSION_GUIDE.html`：**「做不到只读」那条要改**——
      现在能做到了。运营文档里这条是明确写给对外沟通用的，不能滞后
- [x] 9.3 归档二期变更（`permission-menu-requires`）
