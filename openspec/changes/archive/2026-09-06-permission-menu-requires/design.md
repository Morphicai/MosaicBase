# 设计：菜单声明依赖而非拥有私有码

## 现状是怎么坏的

三条链路各自独立，没有共同的事实源：

```
菜单码  ──> getReactRoutes: userPermissions.includes(route.code)  ──> 路由注册与否
接口码  ──> @Perm + 守卫                                          ──> 请求放行与否
授权界面 ──> PermissionModal 勾菜单树(SYSTEM_ROUTES 静态)          ──> 写进 op_sys_role_menu
```

`op_sys_role_menu.permission_code` 这一列同时装着两类语义完全不同的字符串——
「能看某个页面」和「能调某类接口」——但没有任何地方记录哪个页面需要哪个接口。
同步全靠配置的人记得住，记不住也不会报错。

超管路径（`type === 0` → `['*']`）让这个缺陷在日常开发中完全不可见：
`admin` 是唯一的 type=0 账号，任何按角色授权的账号才会撞上。

## 决策

### D1：`requires` 用「任一命中」（canAny），不是「全部命中」

先把依赖分成两类，这是前提：

- **加载期依赖** —— 页面挂载就打的接口。缺了它页面是空的/报错的
- **交互期依赖** —— 点某个按钮才打的接口。缺了它页面能用，少一个功能

`requires` **只列加载期依赖**。交互期依赖属于按钮粒度，本期不建模——
但也不能塞进 `requires` 冒充页面依赖，否则会把「少一个按钮」升级成「整页不可见」。

实例：数据集合页 `useEffect` 只调 `dataCollectionApi.listCollections`
（`DataCollections`）；`formApi.generate`（`FormManagement`）在 `handleGenerate`
里，是「智能生成」按钮。所以 `requires: ['DataCollections']`，`FormManagement`
不进去。创建文章同理：`Files` 只服务于图片上传按钮。

这样一来绝大多数页面的 `requires` 只有一个元素，canAny/canAll 之争在常见路径上
不存在。真正需要多元素的是**聚合型页面**（工作台同时展示角色数与用户数），
而那里的正确语义恰恰是「有哪块看哪块」——canAny。

> 代价：聚合页可能出现「进得去但某个区块空/报错」。这是**故意选的**——
> 相比「因为缺一个次要码整页看不见」，前者可恢复且可解释。区块级降级
> 是页面自己的事，不该由菜单可见性代劳。

### D2：容器节点的可见性由子节点决定（`hasChildPermission`）

已拍板。容器不写 `requires`，`filterMenus` 递归看子节点，一个都不剩就把容器也删掉。

理由：容器没有 `path`，给它独立的码会造出「点了不动的空壳菜单」——
`embed-submenu` 那期已经在动态服务菜单上验证过这条（见
`routes.service-menu.test.js` 的「所有子项都无权限时，父菜单自己消失」）。
静态菜单沿用同一条规则，两套菜单的行为才一致。

### D3：下钻页不再单独授权

`ArticleCreate` / `ArticleEdit` / `DocumentEdit` / `DocumentPreviewEditor` /
`DictionaryDataManagement` 都是从列表页点进去的，菜单里根本不出现。给它们
独立的码只制造了一种失败模式：**列表页看得见、点编辑打不开**——今天正在发生的那个。

它们改为继承所属列表页的 `requires`。可达性判据变成「能看列表就能编辑」，
这与后端现状一致（列表和编辑走同一个 `@Perm`，如 `ContentManagement`）。

> 真需要「只读」这一档时，正确做法是给接口加 `action` 段
> （`content:article:read` vs `content:article:write`），而不是靠前端藏一个路由——
> 藏路由挡不住直接发请求。这是四期的事。

### D4：本期**不**接入 `@optimus/permission`，判定仍用 `includes`

原本打算把 `getReactRoutes` / `filterMenus` / `PermissionManager` 三处判定
收敛到一期那个包。实测后否掉了——一期的包**完全无法处理存量扁平码**：

```
matches("ContentManagement", "ContentManagement")  → false
matches("*",                 "ContentManagement")  → false   ← 超管也不行
```

`parse()` 要求三段，扁平码在第一步就 fail-closed。所以接入这个包的前提是
先把 19 个后端码（约 80 处 `@Perm`）+ 33 个菜单码全部迁到
`namespace:resource:action`。

**那次迁移单独成一期，排在本期之后。** 理由不是工作量，是可验证性：
本期的价值全部押在 D6 那条断言上——它必须**先红后绿**才能证明缺陷被修复。
如果同时改 80 个装饰器，断言变红时无从区分是「缺陷还在」还是「重命名漏了一处」。

因此本期 `canAny` 的语义用一个**局部实现**（`routes.js` 内，十行以内）：
`requires.some(c => perms.includes('*') || perms.includes(c))`。
迁移那一期再把它换成包里的 `canAny`，届时函数签名不变，替换是一行的事。

> 这也符合已定的「重命名放最后」。本期只动**结构**（谁依赖谁），
> 不动**名字**（叫什么）——两件事分开做，每一步都能独立验证。

### D5：路由全量注册，用页面守卫拦，不再靠"不注册"

现状是无权限就不生成 `<Route>`，URL 落到 `path="*"` 吃 **NotFound**。
收藏的链接、同事发的链接，点开显示"页面不存在"——误导，且无法自助排查。

改为：`SYSTEM_ROUTES` 全量注册，每条路由包一层 `<RequirePerm requires={...}>`，
不通过时渲染「无权限」页（写明需要哪个码、找谁开）。

**先说清楚不构成理由的那条**：两种方式的安全性**完全一样，都是零**。
`routes.js` 编译进 bundle，路由表和码是公开的；真正的边界是后端 `@Perm`。
所以"不注册藏得更严"是错觉。既然安全性无差别，就按体验与可维护性选。

选守卫的实际收益：

- 404 → 「无权限，需要 `ContentManagement`」。前者要靠人来猜，后者自解释
- `getReactRoutes` 那段 filter 整个删掉，路由表变成静态常量
- 少一类 bug：现在路由由 `useEffect([userPermissions])` 重新生成，
  权限一变要重算整棵树；静态路由没有这个时序问题
- **菜单与访问解耦**：菜单只管"显示什么"，守卫只管"能不能进"。
  现在两者各写各的判据，已经不一致了（见 tasks 3.6 的 fail-open）

懒加载不受影响：守卫先判，通过才渲染 `<Suspense><Component/></Suspense>`，
不通过不触发 `import()`。

> 唯一让出去的东西：守卫有 bug 时页面会渲染出来，而"不注册"不会。
> 但那时页面也是空的——数据全在后端 `@Perm` 后面。代价可接受。

### D6：CI 断言——让这个缺陷永远红一次

新增测试：对每个角色、每个菜单叶子，若角色持有该叶子 `requires` 里的**任一**码，
则该叶子必须出现在 `getMenuTree` 的结果里。

这条断言的价值在于它**对着种子数据跑**。今天的种子数据会让它立刻失败
（管理员持有 `ContentManagement` 却看不到分类管理），修完种子数据才转绿。
以后任何人改角色配置或加页面，漏配会在 CI 里暴露，而不是等某个客户登录后发现。

## 映射表怎么来的

`scripts/menu-perm-map.py` 自动追踪：

```
routes.js COMPONENT_MAP ──> 页面文件
  ──> 递归解析相对 import，收集 src/services/* 与 src/apis/* 模块
  ──> 模块 → URL 前缀（表内置）
  ──> URL 前缀 → 控制器 @Perm 码（表内置）
```

**已知局限，实施时必须人工过一遍**：

1. **不区分加载期 / 交互期调用**（D1 的关键区分）。脚本只看 import，不看调用点。
   已人工核对的：数据集合（generate 是按钮）、创建/编辑文章（Files 是上传按钮）。
   其余页面在 tasks 里逐个确认
2. 两张前缀表是手工维护的，加新控制器要同步
3. `apis/user.js` 是**登录模块**（`/login`、`/changePassword`），不是用户管理模块——
   曾把「个人中心」误判成需要 `PermUsers`，实际 `changePassword` 挂在无 `@Perm` 的
   `@Controller()` 上，登录即可用。同类陷阱：路径名和模块名不一定对应控制器归属

## Open Questions

- 「管理员」角色修正后应该等于什么集合？两个选项：(a) 补齐缺的 9 个页面对应的
  接口码——但它其实已经持有，真正要改的是**菜单不再要私有码**，角色数据可能一行都不用动；
  (b) 顺便把角色重新定义为「除权限管理外的全部」。倾向 (a)，改动面最小且可验证
- 超管仍走 `type === 0 → ['*']` 旁路。是否在本期一并改为「超管 = 持有 `*` 码的角色」，
  让判定只有一条路径？倾向**不改**——那会动到登录与初始化链路，风险与本期不相称
