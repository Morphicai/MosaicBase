# admin-menu Specification

## Purpose
管理端侧边栏菜单与前端路由的可见性模型：菜单节点如何声明它依赖的**接口码**，
以及"看得见"与"进得去"这两件事如何保持一致。

## Requirements

### Requirement: 菜单节点声明它依赖的接口码
菜单节点 SHALL 用 `requires: string[]` 声明「进入这个页面需要哪些接口码」，
而不是拥有一个只用于可见性判断的私有码。`requires` 里的每个值 MUST 是后端某个 `@Perm` / `@PermResource`
实际声明的码，且 MUST 是**具体的三段码**（不写通配——声明侧写通配等于让
声明方自己把门放宽）。

#### Scenario: 持有依赖码即可见
- **WHEN** 菜单节点声明 `requires: ['platform:content:read']`，用户持有 `platform:content:read`
- **THEN** 该节点在菜单中可见，访问其路径正常渲染页面

#### Scenario: 不持有任何依赖码则不可见
- **WHEN** 节点声明 `requires: ['platform:content:read']`，用户不持有该码
- **THEN** 节点不在菜单中；直接访问其路径渲染「无权限」页而非 404

#### Scenario: 任一命中即可见（聚合型页面）
- **WHEN** 节点声明 `requires: ['platform:user:read', 'platform:role:read']`，用户只持有 `platform:role:read`
- **THEN** 节点可见——页面自行降级展示能取到的部分

#### Scenario: 超管通吃
- **WHEN** 用户权限为 `['*']`
- **THEN** 所有声明了 `requires` 的节点均可见

#### Scenario: 空 requires 视为最严
- **WHEN** 节点声明 `requires: []` 且未声明 `public`
- **THEN** 节点不可见（空数组语义是"无人可见"，不是"无限制"）

### Requirement: 三种可见性状态互斥且穷尽
每个菜单节点 SHALL 属于且仅属于以下四种状态之一：`public`（登录即可见）、
声明了 `requires`（按码判定）、`superAdmin`（仅系统超级管理员可见）、容器节点
（可见性由子节点决定）。`superAdmin` 节点 MUST 对应后端同等系统超级管理员授权，
不得仅依靠前端隐藏。

#### Scenario: 公开页面
- **WHEN** 节点声明 `public: true`
- **THEN** 任何已登录用户可见，不检查任何码

#### Scenario: 超级管理员页面
- **WHEN** 节点声明 `superAdmin: true`，当前用户权限为 `['*']`
- **THEN** 节点可见并可访问其路径

#### Scenario: 普通管理员访问超级管理员页面
- **WHEN** 节点声明 `superAdmin: true`，当前用户不具备超级管理员身份
- **THEN** 节点不在菜单中；直接访问其路径渲染「无权限」页而非 404

#### Scenario: 容器节点跟随子节点
- **WHEN** 容器节点自身不声明 `requires` 或 `superAdmin`，其子节点中至少一个可见
- **THEN** 容器可见，且只渲染可见的那些子节点

#### Scenario: 子节点全不可见时容器消失
- **WHEN** 容器的所有子节点都不可见
- **THEN** 容器本身也不渲染——容器没有 `path`，留下就是点不动的空壳

### Requirement: 下钻页继承所属列表页的可见性
从列表页点击进入的详情/编辑页 SHALL NOT 拥有独立的可见性码，其可达性
由所属列表页的 `requires` 决定。

#### Scenario: 能看列表就能打开编辑页
- **WHEN** 用户可见「新闻管理」列表（持有 `platform:content:read`）
- **THEN** 点「编辑」进入 `/article/edit/:id` 正常渲染

#### Scenario: 看不到列表则编辑页也进不去
- **WHEN** 用户不持有 `platform:content:read`
- **THEN** 直接访问 `/article/edit/:id` 渲染「无权限」页

### Requirement: 无权限时渲染「无权限」页而非 404
所有 `SYSTEM_ROUTES` 中的路由 SHALL 全量注册；访问控制由页面守卫完成。
守卫拒绝时 MUST 渲染「无权限」页并写明缺少哪个码，MUST NOT 落到 404。

#### Scenario: 无权限访问给出可行动的提示
- **WHEN** 用户访问一个自己不满足 `requires` 的路径
- **THEN** 页面显示「无权限」，并写明需要的权限码

#### Scenario: 不存在的路径仍是 404
- **WHEN** 用户访问一个 `SYSTEM_ROUTES` 里根本没有的路径
- **THEN** 显示 404——「没有权限」与「不存在」是两件事，不能都表现成 404

#### Scenario: 守卫不触发未授权页面的懒加载
- **WHEN** 守卫判定不通过
- **THEN** 该页面组件的 `import()` 不被触发

### Requirement: 角色配置与页面可达性的一致性断言
测试 SHALL 对种子数据中的每个角色断言：若角色持有某菜单节点 `requires` 中的
任一码，则该节点必须出现在菜单树与已注册路由中。

#### Scenario: 现有种子数据暴露缺陷
- **WHEN** 对「管理员」角色（持有 `platform:content:read`）跑该断言
- **THEN** 修复前断言失败（分类管理/全部文章/创建文章/编辑文章等 9 个页面缺失），
  修复后转绿

#### Scenario: 新增页面漏配会被拦下
- **WHEN** 新增一个声明了 `requires` 的页面，但没有任何角色持有对应码
- **THEN** 断言不失败（这是合法的"暂无人可见"），但配置了码却进不去的情况必失败

## 背景：被本能力取代的旧模型

### 旧模型：菜单节点拥有独立的可见性权限码（已取代）
**Reason**: 菜单码与接口码是两套独立字符串、无关联机制，靠人肉同步。已导致
「管理员」角色持有 `platform:content:read` 却无法进入分类管理/创建文章/编辑文章
等 9 个页面——路由压根不注册。该缺陷被 `type=0` 超管的 `['*']` 旁路长期掩盖。

**Migration**: 33 个菜单叶子的 `code` 字段删除，改为 `requires`，映射关系由
`scripts/menu-perm-map.py` 追踪「页面 → service/api 模块 → URL 前缀 → `@Perm`」
得出。存量码不做兼容（项目未上线）。
