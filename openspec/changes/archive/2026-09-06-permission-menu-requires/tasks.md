## 1. 确定映射表

- [x] 1.1 用 `scripts/menu-perm-map.py` 复算一遍，与下表比对。脚本**不区分
      加载期/交互期调用**（见 design 的"已知局限"），下表的第三列是人工核对结果
- [x] 1.2 逐页确认「加载期 vs 交互期」。已核对的见下表，未标注的需要打开页面看
      `useEffect` / `useMount` 里到底调了什么

**最终 `requires`（第三列进不了 `requires`，那是按钮粒度，四期再做）**

| 菜单 | `requires` | 交互期依赖（不进 requires） |
|---|---|---|
| 工作台 Dashboard | `public: true` | `PermUsers`,`PermRoles`（已 `showTip:false` 静默降级） |
| 用户列表 PermUsers | `['PermUsers']` | `PermRoles` |
| 角色管理 PermRoles | `['PermRoles']` | `PermUsers` |
| 分类管理 | `['ContentManagement']` | |
| 全部文章 | `['ContentManagement']` | |
| 新闻管理 | `['ContentManagement']` | |
| 活动管理(文章) | `['ContentManagement']` | |
| 创建文章 | **删码，继承列表页** | `Files`（图片上传） |
| 编辑文章 | **删码，继承列表页** | `Files` |
| 表单管理 | `['FormManagement']` | |
| 数据集合 | `['DataCollections']` | `FormManagement`（智能生成按钮，已核对） |
| 多语言管理 | `['I18nManagement']` | |
| 智能助理 | `['AgentConsole']` | 走 `/agent-api`，由 agent-service introspect 校验 |
| 服务状态 | `['ServiceOps']` | |
| 子应用 EmbedApp | `public: true`（现状保留） | |
| 表单填报 FormFill | `public: true`（现状保留） | |
| 文案管理 | `['DocumentManagement']` | |
| 文档编辑 | **删码，继承文案管理** | |
| 官网编辑器 | **删码，继承文案管理** | |
| 文件管理 | `['Files']` | |
| 短链管理 | `['ContentShortLink']` | |
| 活动中心 | `['ActivityCenter']` | |
| 奖励发放记录 | `['RewardClaimRecord']` | |
| 订单管理 | `['OrderManagement']` | |
| 预约管理 | `['Appointment']` | |
| 操作日志 | `['OperationLog']` | |
| 数据库备份 | `['DatabaseBackup']` | |
| 字典管理 | `['DataCollections']` | |
| 字典数据管理 | **删码，继承字典管理** | |
| ShortToken | `['ContentShortLink']` | 与短链管理**不是**同一个页面：这个带统计卡片、管所有来源，那个带二维码与新建 |
| 使用说明 HelpPage | `public: true`（纯静态，不打任何接口） | |
| 系统安装 Setup | 保持 `hidden`（匿名接口 `/setup/*`） | |
| 个人中心 UserProfile | `public: true` | 只调 `/changePassword`，挂在无 `@Perm` 的 `@Controller()` 上 |

- [x] 1.3 ~~删 `PartnerDataManagement`~~ —— **判断错误，已回滚**。它没有页面，
      但**仍是活的接口码**：守着 partner-service 的
      `POST /biz/partner/admin/cache/refresh`。`ROADMAP.md:362` 说的"孤儿码"指的是
      页面下线，不是码没用了；我只 grep 了 optimus-api 就下了结论。
      删掉的后果是除超管外没人能刷新积分缓存，且没有任何地方会报错。
      已补断言「每个后端 `@Perm` 码都至少有一个角色持有」钉死这个方向

## 2. 断言测试先行（必须先红）

- [x] 2.1 写一致性断言：对种子数据每个角色 × 每个菜单叶子，若角色持有该叶子
      `requires` 里任一码，则叶子必须出现在 `getMenuTree` 结果中，
      且访问其路径时 `RequirePerm` 必须放行
- [x] 2.2 **确认它对着当前代码是红的**，且失败信息precisely指出那 9 个页面
      （分类管理/全部文章/创建文章/编辑文章/文档编辑/官网编辑器/字典管理/
      字典数据管理/ShortToken）。红不起来说明断言写错了，不要往下走
- [x] 2.3 补一条反向断言：不持有任何 `requires` 码 → 叶子不在菜单，且守卫拒绝
      （防止改出"藏了菜单但守卫放行"的假安全）

## 3. 改造 routes.js

- [x] 3.1 按 1.2 的表给 `SYSTEM_ROUTES` 加 `requires`（28 个节点）。
      下钻页**保留节点**（它们有各自的 path，仍要注册路由），`requires` 直接
      写成与所属列表页相同的值——"继承"不做成机制，多一层间接没有收益
- [x] 3.7 删掉 `code` 字段。**卡在 4.1**：`PermissionModal` 与
      `routes.service-menu.test.js` 还在读它。判定逻辑已经不用 `code` 了，
      留着只是没清理干净，不影响行为
- [x] 3.2 实现局部 `canAny(perms, requires)`（十行内）：
      `requires.some(c => perms.includes('*') || perms.includes(c))`。
      **空数组返回 false**——语义是"无人可见"而非"无限制"
- [x] 3.3 **路由改为全量注册 + 页面守卫**（见 design D5）：
      - `getReactRoutes` 去掉按码过滤，只做「有 path + 有 component」的形态过滤
      - 新增 `<RequirePerm requires={...}>`，不通过时渲染「无权限」页，
        写明缺哪个码；**通过才渲染 `<Suspense><Component/></Suspense>`**，
        不通过不触发 `import()`
      - `<Route path="*">` 仍是 404——「没权限」与「不存在」必须区分开
      - 下钻页用所属列表页的 `requires`
- [x] 3.4 `filterMenus` 改用它，容器节点走 `hasChildPermission`
- [x] 3.5 修掉已知的顶层泄漏：`children.some(child => child.isDynamicMenu || ...)`
      会让无权限用户看到顶层容器（排查阶段已确认，一并处理）
- [x] 3.6 **修掉 `filterMenus` 的 fail-open**（`routes.js:921`）：
      `if (!userPermissions.length) return true;` —— 权限数组为空时**显示全部菜单**。
      而 `getUserPermissions` 在接口失败时正是返回 `[]`（`App.js` catch 分支 +
      `getUserPermissionCodes` 自身 catch）。即 `/perm/user/codes` 一挂，
      所有人看到完整菜单。路由侧没有这条旁路，所以表现为"菜单全出来、点进去全 404"。
      菜单 fail-open、路由 fail-closed，方向还相反。改为返回 false

## 4. 授权界面

- [x] 4.1 `PermissionModal` 的勾选项从「菜单树」改为「接口码清单」
- [x] 4.2 勾某个码时展示"这会让他能进哪些页面"（反查 `requires` 包含该码的叶子）。
      这是本期对使用者最直接的价值：配错了当场看得见
- [x] 4.3 数据源改为动态——现状是 `const menuTreeData = convertMenusToTreeData(SYSTEM_ROUTES)`
      写死静态路由，动态服务菜单（embed 子应用）根本勾不到

## 5. 种子数据与收尾

- [x] 5.1 跑 2.1 的断言。**预判成立：角色的码一行都没改**——管理员本来就持有
      那几个接口码，缺陷全在菜单要私有码，改判定就够了。
      （另补了一条 `FormManagement` 种子，但那是独立的漏配，见下）
- [x] 5.1b 补种子 `FormManagement`：它只在 dev 库手工插过、从未进任何种子文件，
      全新安装的管理员拿不到，表单管理页直接进不去。id 沿用 dev 的 31——
      本表只有 `PRIMARY KEY(id)`，没有 `UNIQUE(role_id, permission_code)`，
      换 id 会让 `INSERT IGNORE` 在 dev 上插出重复行
- [x] 5.2 删除 `op_sys_role_menu` 里已失效的**菜单码**行（`ShortToken` 及各下钻页码——
      页面都保留，只是不再用私有码判可见性）。`PartnerDataManagement` **不删**——
      页面也一并下线），SQL 与种子文件同步
- [x] 5.3 在**全新库**上跑一遍初始化，与 dev 库做字节比对（沿用 embed-submenu
      那期的做法——种子数据的坑只在新装时暴露）
- [x] 5.4 起 optimus-api + optimus-ui，真实登录验证（验证账号已用完删除）：
      - `type=1` + 管理员角色 → `/#/articles/create` **正常渲染编辑器**（改前这条路由不注册）
      - 同一账号访问不存在的路径 → 仍是 404，文案已改成"这条路径不存在"
      - 零码账号 → 侧边栏只剩「工作台」「使用说明」两个 public 页；
        访问 `/#/articles/create` 得到 **「无权限访问，需要 `ContentManagement`」**
      - 授权界面：`PartnerManagement` 标「子应用」→ 可进入合伙人服务1；
        `PartnerDataManagement` 标「未对应任何页面」(它确实没页面,但接口码是活的)
- [x] 5.5 **给 dev 种一个非超管账号**。本期这个缺陷能长期存在，根因就是唯一的
      真实账号是 `type=0` 超管、走 `['*']` 绕过全部判定——没人能在日常开发里
      撞到按角色授权的行为。仅 dev 用，不进生产种子
      → 归档时补上：`scripts/dev-seed-role-account.mjs`。做成脚本而不是种子 SQL，
        因为种子要进仓库而账号密码不该进仓库——密码运行时随机生成、只打印一次、
        不落任何文件

## 6. 文档

- [x] 6.1 更新 `docs/PERMISSION_MODEL.html` 的菜单模型章节，写明三种可见性状态
- [x] 6.2 在 `scripts/menu-perm-map.py` 顶部写清两张前缀表要跟着新控制器同步
