## Why

子应用接入平台现在要**管理员手填 16 个字段**（服务目录一整行），其中大部分是
子应用自己最清楚、平台只能照抄的东西：健康检查路径、路由前缀、入口类型、
它有哪些权限。权限尤其糟——`partner-service:*` 与 `demo-activity:app:*`
现在是**手写进种子 SQL** 的，而三方团队没有平台仓库写权限，这条路对他们走不通。

仓库里已经有一处同形状的自声明在跑：服务目录存 `tools_path`，agent-service
去那个端点拉子服务的 Agent 工具声明，管理员登记即生效。把它泛化成
**一份完整的 manifest**（路由 + 权限 + 入口 + 探测路径），就是本变更。

**为什么要有版本概念**：平台与子服务独立发版，三方团队更无法要求同步升级。
没有协议版本，平台加一个必填字段就会让所有存量子应用的 manifest 失效；没有内容修订，
"子应用悄悄改了权限清单或路由前缀"没有任何痕迹。

反面教材就在仓库里：`admin-embed` 的握手消息带着 `version: 1`，
而基座侧（`IframeApp/index.jsx`）**从来没读过它**——只判 `msg.type`。
一个没人分支的版本号比没有更糟，它营造了"兼容性有人管"的错觉。

## What Changes

- **子应用在约定固定路径上暴露一份 manifest**：路由前缀、入口类型、探测路径、
  菜单默认值、权限清单（资源 + 动作 + 用途）。声明与实现同库同版本
- **平台主动拉取，不是子应用推送**。登记谁能接入仍是管理员的动作——
  自描述不等于自行接入，这正是注册制的含义。子应用因此**不需要平台地址、
  也不需要平台颁发的凭据**
- **manifest 字段分两类**，平台侧强制区分：
  - **自声明**——子应用说了算（探测路径、入口类型、权限清单、菜单默认值）
  - **平台裁决**——忽略 manifest 中的值（`key`、`baseUrl`、`enabled`、`trustLevel`、
    `grants`、`parentKey`、`sortOrder`）
- **两种版本，各管一件事**：
  - `manifestVersion`（协议版本）——平台按它选解析路径，**必须真的分支**，
    且 CI 里要有解析旧版本的测试
  - `revision`（内容修订）——**由平台按内容指纹计算，不采信子应用自报**
- **变更按影响分档生效**：改菜单标题直接生效；新增资源生效但产生"谁该获得它"
  的待决事项；改路由前缀必须平台裁决；`trustLevel` / `grants` 忽略
- **manifest 历史留存**：每个生效版本存指纹、时间、来源
- **拉取状态可见**：上次成功时间、当前生效指纹、最近失败原因。
  拉取失败**不清除**已生效的 manifest——一份半年前的 manifest 被当成现状，
  比拉不到更危险
- **权限清单接入授权界面**：资源列表改为「平台声明 + 各子应用 manifest」的汇总，
  取代当前从前端静态菜单树推导
- **`permissions.registry.json` 降级**：只保留 namespace 归属与无代码资源的例外
- 新增 `perm:sync` 工具：`--check`（CI 对账）与 `--write`（本地生成 diff）。
  **不提供自动同步**——声明必须是权威而非代码的镜像

不改的：`op_sys_role_menu` 表结构、判定语义、超管 `['*']`、服务目录 `grants` 的语义。

## Capabilities

### New Capabilities
- `subapp-manifest`: 子应用 manifest 的结构、协议版本与内容修订、拉取与归属校验、
  自声明字段与平台裁决字段的分界、变更分档生效、历史留存

### Modified Capabilities
- `permission-codes`: 两条 Requirement 的事实来源变了——「资源必须登记」从手工维护
  `permissions.registry.json` 改为由应用声明产生；「授权界面以资源为单位」的资源清单
  从前端静态菜单改为 manifest 汇总，因而首次覆盖子应用资源

## Impact

- **新包** — 平台自身的权限声明单独成包，`optimus-api` 与 `optimus-ui` 都 import
- `packages/permission` — 新增并使用 `defineCatalog` 作为平台权限目录；子应用使用
  JSON manifest 声明同形状的权限目录，不把旧的 `definePermissions` 当作生产事实源
- `packages/optimus-api` — 按固定路径拉取 manifest 并校验；落库、历史表与拉取状态；
  一次 migration
- `packages/partner-service` — 暴露 manifest 端点，成为第一个走通全链路的子服务
- `packages/optimus-ui` — `getGrantableCodes()` 数据源从静态菜单改为接口
- `packages/admin-embed` — 顺带把 `version` 从装饰改成基座真的校验（否则协议版本这套
  在 embed 这一侧仍然是假的）
- `scripts/` — 新增 `perm:sync`；`check-perm-codes.mjs` 的登记层改为对账声明
- `permissions.registry.json` — 结构缩减

**排序**：本变更是 `permission-model-gaps` 缺口 ①（通配码落库）的**前置**。
展开 `资源:*` 需要知道「这个资源有哪些动作」，而那个答案只有声明能给。
同时它吃掉了 `PERMISSION_MODEL.html` §15 规划的第四期「子应用声明 + 自动发现」——
协议定两遍的成本远高于一次做对。
