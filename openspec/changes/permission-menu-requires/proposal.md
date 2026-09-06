## Why

排查发现一个**已经存在、但被超管身份掩盖的真实缺陷**。

`getReactRoutes` 用**菜单码**决定注册哪些路由（`userPermissions.includes(route.code)`），
后端守卫用**接口码**（`@Perm`）决定放行哪些请求。这是两套独立的字符串，靠人肉保持同步，
没有任何机制把它们关联起来。

后果：持有「管理员」角色的 type=1 用户，**9 个页面的路由压根不会注册**，其中包括
创建文章、编辑文章、文档编辑——而这些页面需要的接口码（`ContentManagement` /
`DocumentManagement` / `DataCollections` / `ContentShortLink`），该角色**全都持有**。
也就是说：接口调得通，页面进不去，点「编辑」落到 FallbackComponent。

| 进不去的页面 | 菜单码（角色缺） | 页面实际需要的接口码（角色有） |
|---|---|---|
| 分类管理 | `CategoryManagement` | `ContentManagement` |
| 全部文章 | `AllArticles` | `ContentManagement` |
| 创建文章 | `ArticleCreate` | `ContentManagement`,`Files` |
| 编辑文章 | `ArticleEdit` | `ContentManagement`,`Files` |
| 文档编辑 | `DocumentEdit` | `DocumentManagement` |
| 官网编辑器 | `DocumentPreviewEditor` | `DocumentManagement` |
| 字典管理 | `DictionaryManagement` | `DataCollections` |
| 字典数据管理 | `DictionaryDataManagement` | `DataCollections` |
| ShortToken | `ShortToken` | `ContentShortLink` |

**今天没人撞到，只是因为唯一的真实账号 `admin` 是 `type=0` 超管**——
`getUserPermissions` 对超管直接返回 `['*']`，整条判定被绕过（`App.js:41`、
`perm.service.ts:73`）。换成任何一个按角色授权的普通管理员，后台立刻残废。
这不是"配错了一条数据"，是**模型本身没有表达「这个页面要什么」的位置**，
所以配错了也没人能发现。

同一个根因还产生另一类症状：授权界面（`PermissionModal`）勾的是菜单树，勾完
不提示还差哪个接口码；运营角色勾了「数据集合」，但「智能生成」按钮打的是
`/form/generate`（`@Perm("FormManagement")`），角色没有这个码，点下去必 403。

背景与整体模型见 `docs/PERMISSION_MODEL.html`；一期（纯函数核心包
`@optimus/permission`）已归档于 `archive/2026-09-05-permission-model-core`。

## What Changes

**核心改动：菜单不再拥有自己的私有码，改为声明它依赖哪些接口码。**

菜单节点的可见性由三种状态之一决定，互斥且穷尽：

| 状态 | 写法 | 语义 |
|---|---|---|
| 公开 | `public: true` | 登录即可见（已有能力，保留） |
| 需要权限 | `requires: ['ContentManagement', ...]` | **任一命中**即可见（`canAny`） |
| 容器 | 不写 `requires`，只有 `children` | 可见性由子节点决定（`hasChildPermission`） |

- 删除 33 个菜单叶子上的 `code` 字段，换成 `requires`；映射关系由
  `scripts/menu-perm-map.py` 逐个追踪「页面 → service/api 模块 → URL 前缀 →
  控制器 `@Perm`」得出，不是拍脑袋填的
- `getReactRoutes` / `filterMenus` / 容器折叠三处判定改用同一个 `canAny` 语义
  （本期在 `routes.js` 内局部实现，十行以内）
- 清理两个已确认的坏码：`PartnerDataManagement`（孤儿码，不对应任何页面或接口）、
  `ShortToken` 这个**菜单码**（页面保留，改为 `requires: ['ContentShortLink']`——
  它与短链管理是同一控制器上的两个不同视图，不是重复入口）
- 删除不该是码的码：下钻页（`ArticleCreate`/`ArticleEdit`/`DocumentEdit`/
  `DocumentPreviewEditor`/`DictionaryDataManagement`）不再单独授权，
  它们的可达性由所属列表页的 `requires` 决定
- `HelpPage`（纯静态、不打任何接口）改成 `public: true`
- 修正种子数据里「管理员」角色的码集合，并加一条**断言测试**：
  任何角色若持有某接口码，就必须能进到所有 `requires` 命中该码的页面——
  这条断言会让今天这个缺陷在 CI 里直接变红

**存量 40 个码不做兼容**（项目未上线，已确认）。

## Impact

- `packages/optimus-ui/src/constants/routes.js` — 菜单声明与两个过滤函数
- `packages/optimus-ui/src/pages/role/components/PermissionModal.jsx` — 勾选项从
  菜单码变为接口码，并展示"勾了它能进哪些页面"
- `packages/optimus-api/db/*.sql` — 角色种子数据
- `scripts/menu-perm-map.py` — 映射工具，纳入仓库以便复算

**不在本期**：
- **三段码迁移**（19 个后端码 / 约 80 处 `@Perm`）—— 见 design D4：
  一期的 `@optimus/permission` 无法处理扁平码，接入它必须先迁移；
  但迁移与本期同做会让 D5 那条「先红后绿」的断言失去判别力。单独一期，紧随其后
- `PermissionManager.js` 改为委托 `@optimus/permission` —— 依赖上述迁移
- 码字典表、菜单表入库、子应用 `menusPath` 自动发现、按钮级操作粒度（`action` 段）
