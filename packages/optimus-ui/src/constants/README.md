# 路由与菜单常量使用说明

> 适用范围：[保留的旧后台](../../README.md)；不是mosaic-admin的开发、部署或交付说明。

## 概述

`routes.js` 是整个管理端的**路由 + 菜单 + 权限编码**唯一定义处，取代了早年把菜单存在数据库、
登录后 `getAllMenu()` 拉回来的做法。好处：

1. **版本控制**：菜单配置纳入代码版本管理，改动能在 diff 里看见
2. **类型安全**：常量集中定义，避免到处散落魔法字符串
3. **易于维护**：路由、组件映射、权限编码在同一个文件里对齐
4. **性能**：静态部分零请求，登录后只要拿到用户权限编码就能渲染

> 旧文档里提到的 `constants/menus.js` / `SYSTEM_MENUS` / `getMenuByCode` /
> `getButtonPermissions` **都已经不存在**。现在的模块是 `constants/routes.js`，
> 常量叫 `SYSTEM_ROUTES`。仓库里还能搜到 `constants/menus` 的地方
> （`utils/menuMigration.js`、`pages/routes.bak.new.js`）都是没跟着改的历史残留，
> 别照着抄。

## 模块构成

```
constants/routes.js
├── MENU_TYPES          菜单类型枚举
├── COMPONENT_MAP       component 字符串 → React.lazy 组件
├── SYSTEM_ROUTES       静态路由/菜单树（本文件的主体）
└── 一堆导出函数        见下方「API 一览」
```

### 菜单类型

- `MENU (1)`：菜单/目录，对应页面路由
- `TAB (2)`：标签页（预留，暂无使用）
- ~~`BUTTON (3)`~~：**已移除**，不再支持按钮级别权限控制

### 权限编码规则

**三段码：`namespace:resource:action`**，全小写 slug，如 `platform:user:read`、
`marketing-service:marketing:write`。三段的含义：

- `namespace` — 谁声明的。平台自己的是 `platform`，业务子服务用服务目录里的 `key`
- `resource` — 管哪一类东西（`user` / `content` / `order`）
- `action` — 做什么。目前只有 `read` 与 `write` 两种

页面**声明自己需要什么**，写在 `requires` 数组里（任一命中即可进）。声明侧必须是
**具体码**，不能写通配——`requires: ['platform:content:*']` 语义含糊（"任意内容权限"？
"全部内容权限"？），等于让声明方自己把门放宽。

授权侧（发给角色的码）允许**后缀通配**：`platform:content:*` 覆盖该资源的所有动作，
`platform:*` 覆盖整个命名空间。通配只能是后缀——`*:content:read` 这种中缀通配不支持，
因为命名空间边界是整套设计的安全支点，一个服务只能声明自己 namespace 下的码。

判定统一走 `@mosaic-base/permission` 的 `matches()`，**前端菜单、前端路由守卫、
optimus-api 守卫、子服务守卫四处同一份实现**。这行判断此前各存一份，已经漂过一次。

> 早年是扁平码（`ContentManagement` 之类），一个码等于一个模块的全部操作，
> "能看不能改"这种角色根本表达不出来。扁平码现在**不是合法形态**，`matches()`
> 对它 fail-closed；`pnpm check:perm-codes` 会在 CI 上拦住漏改的地方。

### 单条路由长什么样

```javascript
{
  id: 'user_list',                 // 全局唯一
  name: '用户列表',                 // 菜单显示名
  requires: ['platform:user:read'],// 需要的权限码（任一命中即可）
  type: MENU_TYPES.MENU,
  path: '/sys/user',               // 没有 path 的是纯目录（父菜单）
  component: 'PermUsers',          // 必须在 COMPONENT_MAP 里有对应项
  icon: 'UserOutlined',            // Ant Design 图标名
  orderNum: 10,
  parentId: 'permission_management',
  exact: true,
  description: '系统用户列表管理',
  // 可选：
  // public: true        免登录/免权限即可访问路由
  // hidden: true        路由可达但不进侧边栏
  // displayNone: true   同样是不进菜单（老写法，两个都还在用）
}
```

> `requires: []` 与缺失 `requires` 都是**拒绝**，不是"无限制"。空数组直觉上像放行，
> 语义必须取最严的那个——这条容易写反。要放行请显式写 `public: true`。

## API 一览

| 导出 | 同步/异步 | 说明 |
|---|---|---|
| `SYSTEM_ROUTES` | — | 静态路由树本体 |
| `COMPONENT_MAP` | — | `component` 字符串到懒加载组件的映射 |
| `getFlatRoutes()` | 同步 | 拍平**静态**路由树 |
| `getFlatMenusWithDynamic()` | **async** | 拍平「静态 + 动态」完整菜单 |
| `getRoutesByType(type)` | 同步 | 按 `MENU_TYPES` 过滤 |
| `getAllPermissionCodes()` | 同步 | 所有**静态**路由 `requires` 里出现过的码 |
| `getAllPermissionCodesWithDynamic()` | **async** | 含动态菜单项的码 |
| `getGrantableCodes()` | **async** | 授权界面的数据源：每个码 + 它解锁哪些页面 |
| `getReactRoutes()` | 同步 | React Router 路由表。**全量注册，不按权限过滤** |
| `canAny(userPermissions, requires)` | 同步 | 判定：持有的码里有没有覆盖 `requires` 任一项的 |
| `canAccessRoute(userPermissions, route)` | 同步 | 守卫判据：`public` 或 `canAny` |
| `getDynamicDocumentMenus()` | **async** | 文档系统生成的菜单项 |
| `getDynamicServiceMenus()` | **async** | 服务目录 embed 入口生成的菜单项 |
| `getFullMenuConfig()` | **async** | 静态 + 上面两种动态，合成完整菜单配置 |
| `getMenuTree(userPermissions)` | **async** | 按权限过滤后的侧边栏菜单树 |
| `generateCASLRules(userPermissions)` | 同步 | 转成 CASL 规则 |
| `validateRouteConfig()` | 同步 | 自检：id/path 唯一性、组件映射、父子关系 |

**注意 `getMenuTree` 是 async**。它内部要去拉文档菜单和服务目录条目，必须 `await`，
直接当同步用会拿到一个 Promise，渲染出空菜单。

## 使用示例

### 1. 获取所有静态路由的权限编码

```javascript
import { getAllPermissionCodes } from '../constants/routes';

const allPermissions = getAllPermissionCodes();
// ['platform:user:read', 'platform:role:read', 'platform:content:read', ...]
```

角色授权界面要的不是裸码列表，而是「这个码能解锁哪些页面」——用 `getGrantableCodes()`：

```javascript
const list = await getGrantableCodes();
// [{ code: 'platform:content:read', pages: ['分类管理', '全部文章', ...], dynamic: false }, ...]
```

需要连动态菜单一起算（比如角色授权页要列全量可授权项）时用异步版：

```javascript
import { getAllPermissionCodesWithDynamic } from '../constants/routes';

const allPermissions = await getAllPermissionCodesWithDynamic();
```

### 2. 根据用户权限生成菜单树（异步）

```javascript
import { getMenuTree } from '../constants/routes';

const userPermissions = ['platform:user:read', 'platform:service:*'];
const menuTree = await getMenuTree(userPermissions);
```

在组件里就是一个 effect：

```jsx
const [menuTree, setMenuTree] = React.useState([]);

React.useEffect(() => {
  getMenuTree(userPermissions)
    .then(setMenuTree)
    .catch(err => {
      console.error('加载菜单失败:', err);
      setMenuTree([]);
    });
}, [userPermissions]);
```

权限过滤规则：`userPermissions` 含 `'*'`（超管）全放行；否则要么自己的 `requires`
被命中，要么子菜单里有命中项（**容器菜单可见 iff 有子项可见**，所以过滤是后序的：
先决定孩子，再决定父亲）。`hidden` / `displayNone` 的项不进菜单，非 `MENU_TYPES.MENU`
的项也不进。

> **空权限数组 = 什么都看不见**，不是兜底放行。以前这里对空数组 fail-open，
> 理由是"未登录/未初始化的兜底"——实际效果是任何拿不到权限的时刻整个后台全部敞开。

### 3. 生成 React Router 路由表

```javascript
import { getReactRoutes } from '../constants/routes';

const routes = getReactRoutes();
// [{ id, path, component, exact, name, requires, public }, ...]
```

只要「有 `path`」「有 `component`」就会出现在结果里——**路由全量注册，不按权限过滤**。
访问控制交给 `<RequirePerm>` 守卫：没权限时渲染「无权限访问」并写明缺哪个码，
而不是让 URL 落到 `path="*"` 吃 404。

> 为什么不是"没权限就不生成 `<Route>`"：那样收藏的链接、别人发来的链接点开都是
> "页面不存在"，既误导又没法自助排查——用户看到 404 只会以为链接坏了。
> 守卫另外保证判定不通过时**不触发懒加载**，不该给的代码不会下发。

动态菜单不生成路由——它们都指向已经存在的参数化路由（见下一节）。

### 4. 页面里的权限判断

按钮级权限已经没有了。页面级判断用 `canAny`，**不要自己写 `includes`**：

```jsx
import { canAny } from '../constants/routes';

// 用户权限数组通常来自登录态
const canSeeServiceOps = canAny(userPermissions, ['platform:service:read']);
```

`includes` 在三段码下是错的：用户持有的可能是 `platform:service:*`，
字符串相等永远比不中。`canAny` 委托给 `@mosaic-base/permission`，和后端守卫同一份判定。

## 动态菜单机制

静态的 `SYSTEM_ROUTES` 只是一半。当前实际渲染的菜单是 `getFullMenuConfig()` 的结果，
= 静态树 + 两路动态来源：

```
getFullMenuConfig()
├── SYSTEM_ROUTES                     静态
├── getDynamicDocumentMenus()   →     挂到 config_center 的 children
└── getDynamicServiceMenus()    →     作为顶层菜单项追加（可带 children）
```

两个动态函数都是**先看登录态**（`storage('access-token')` 取不到就直接返回 `[]`，不发请求），
接口失败也只 `console.warn` 后返回 `[]`——动态部分挂了不能把静态菜单一起带垮。

### 文档动态菜单：`getDynamicDocumentMenus()`

调 `getMenusFromDocument()`，把有 `description` 且 `showOnMenu` 的文档变成菜单项：

```javascript
{
  id: `doc_${doc.id}`,
  name: doc.description,
  requires: ['platform:contact:read'],  // 复用父菜单的权限码
  path: `/edit-doc/${doc.id}`,   // 指向固定的动态路由，不新增路由
  parentId: 'config_center',
  isDynamicMenu: true,
  docId, docKey,
}
```

### 服务目录动态菜单：`getDynamicServiceMenus()`

这是**当前接入子服务的正式姿势**。调 `serviceOpsApi.entries()`（`GET /system/services/entries`，
后端 `@AllowNoPerm()`，登录即可读），把服务注册表里 `enabled` 且 `entryType === 'embed'` 且填了
`embedUrl` 的条目变成菜单项。

> **接口返回的是树，不是平铺数组。** 条目可以用 `parentKey` 归到另一条之下
> （只支持两层），返回的父节点带 `children`。按 key 找某一条时要递归——
> `pages/embed/index.jsx` 的 `findEntry()` 就是干这个的，只扫第一层会让
> 所有子菜单都报 404。

```javascript
{
  id: `svc_${e.key}`,
  name: e.menuTitle || e.key,
  requires: [e.permCode || 'platform:service:read'],  // 没配 permCode 时缺省从紧
  path: `/embed/${e.key}`,            // 全部指向同一个宿主路由；纯分组父节点没有 embedUrl，
                                      // 因此不给 path，点它只展开子项
  // 图标名先在 @ant-design/icons 里校验存在，写错了就退回默认图标
  icon: e.menuIcon && Icons[e.menuIcon] ? e.menuIcon : 'AppstoreOutlined',
  orderNum: DYNAMIC_ORDER_BASE + i * 10,   // 保留段，保序不重排（见「排序」一节）
  parentId: null,
  isDynamicMenu: true,
}
```

条目的 `menuTitle` / `menuIcon` / `permCode` / `embedUrl` / `parentKey` / `sortOrder`
都存在服务注册表（`optimus-api` 的 `op_sys_service_registry`），在「服务状态」页里登记和维护，
改菜单不用改这份代码——**包括顺序**：接口按 `sortOrder ASC, id ASC` 排好后返回，前端只保序。

分组的三条行为值得记住（后端 `listEmbedEntries()` 里有对应注释）：
父节点可以是没有 `embedUrl` 的纯分组条目；父节点被禁用时子节点**提升到顶层**而不是
一起消失（让一条 enabled 的记录静默不可达是更糟的失败）；子项全被权限挡掉时，
没有 `path` 的父节点会自己消失，不留点不动的空壳。

宿主路由是 `SYSTEM_ROUTES` 里那条 `id: 'embed_app'`：`path: '/embed/:serviceKey'`，
`component: 'EmbedApp'`，标了 `public: true` + `hidden: true`——路由本身可达、不进菜单，
页内再按目录里的 `permCode` 做一层展示级校验。**真正的门在子应用自己的后端**
（introspect + 权限码），前端这层只是别让用户点进去看见一个白屏。

### 已经下线的静态路由

合伙人计划管理、合伙人数据管理、外部任务审核这三个原本是静态路由，后随
partner-service 拆分改走 embed 入口；partner-service 已整体从仓库移除（release 删减），
对应的 `pages/partner`、`pages/external-task-review`、
`pages/system/views/PartnerDataManagement` 组件文件与 services 死链按迁移收尾计划
（openspec/changes/extract-partner-service 第 6 组）一并清理，不再保留在磁盘上。

## 维护指南

### 添加新菜单（静态）

1. 在 `SYSTEM_ROUTES` 里加配置，`id` 全局唯一、`requires` 用具体三段码
2. 正确设置 `parentId` 建立父子关系
3. 在 `COMPONENT_MAP` 里补上 `component` 对应的懒加载组件——漏了 `validateRouteConfig()` 会报错
4. 补上 `description`

### 接一个新子服务（动态，推荐）

不用改这个文件。去「服务状态」页登记服务，`entryType` 选 `embed`，填 `embedUrl`、
`menuTitle`、`menuIcon`、`permCode`，菜单下次加载就会出现。

### 修改菜单权限

1. 改对应路由的 `requires`
2. 后端对应接口的 `@Perm` / `@PermResource` 要一起改——**菜单看得见但接口 403
   是最难排查的一类问题**，页面能打开、一按就报错，用户不会知道差的是哪个码
3. 后台角色配置里的旧码也要一起改，否则老角色会突然看不见菜单
4. `pnpm check:perm-codes` 校验形态，`pnpm perm:snapshot -- --check` 校验
   各角色可达的端点集合有没有意外变化

### 删除菜单

1. 从 `SYSTEM_ROUTES` 移除
2. 清理 `COMPONENT_MAP` 里对应项
3. 确认这个码没有别的页面/接口还在用——`routes.perm-consistency.test.js` 里
   有一条断言专门盯"授出去的码还覆盖着某个真实声明"，删过头会红

## 注意事项

1. **权限码复用是正常的**：多个页面共用一个 `requires` 码（内容管理下的六个页面
   都用 `platform:content:read`），不需要也不应该一页一码
2. **父子关系正确性**：`parentId` 必须指向存在的父路由 `id`
3. **路径唯一性**：`path` 不能重复，同样在自检范围内
4. **组件映射**：`component` 字符串必须在 `COMPONENT_MAP` 里能找到
5. **图标名称**：`icon` 用 Ant Design 图标名，动态菜单那边会先校验图标是否存在，静态这边不校验，写错就是运行时报错
6. **排序**：`orderNum` 是**权威字段**，`getMenuTree` 的 `filterMenus` 在每一层
   按它升序（稳定排序，同值保持数组顺序）。静态项按文档顺序编号，每层从 10 起、
   步长 10，留出插入空间——顶层是 10…190。**改顺序改 `orderNum`，不要挪数组位置**
   （挪位置只在同值时才起作用）。
   > 这个字段曾长期只是装饰：19 个顶层节点都认真填着值，但整条渲染链上没有任何
   > sort，改它没有任何反应。启用排序时把当时实际可见的顺序固化进了编号，
   > 所以那次改动视觉零变化；钉桩见 `routes.order.test.js` 第一组。
   > 顺便修掉两处因"反正不生效"而随手写的值：服务条目写死 `50`、
   > 动态文档拿 `parseInt(doc.id)`（文档主键，与展示顺序无关）
   >
   > **动态项落在 `DYNAMIC_ORDER_BASE`（10000）之上**，段内 `BASE + index * 10`。
   > 于是"静态在前、动态追加在后"由字段本身保证，不再依赖 `getFullMenuConfig`
   > 里的数组拼接顺序。服务条目的顺序是后端按 `sortOrder ASC, id ASC` 排好的，
   > 而 `listEmbedEntries()` **不把 sortOrder 带进响应**——前端只能保序，不能重排；
   > 要调服务菜单顺序，改注册表的 `sortOrder`
7. **异步陷阱**：`getMenuTree` / `getFullMenuConfig` / `getFlatMenusWithDynamic` /
   `getAllPermissionCodesWithDynamic` / 两个 `getDynamic*Menus` 全是 async，别当同步用
