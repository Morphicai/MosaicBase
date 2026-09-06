## Why

「子应用接入」这条链在权限这一环是**断的**。服务目录、embed 挂载、introspect 鉴权、探测
四条主链路都已经做到「登记即接入」，唯独权限做不到：子应用有哪些权限，平台无从得知。

后果是每接一个子应用，平台都要改代码或改种子 SQL——`partner-service:*` 与
`demo-activity:app:*` 现在就是**手写进种子 SQL** 的。这与「三方团队也会开发子应用」
这个既定前提直接冲突：外包团队没有平台仓库的写权限，也不该有。

四个零件里三个已经躺在仓库里没接线：

| 零件 | 状态 |
|---|---|
| `definePermissions(ns, { resource: [actions] })` | 写好、有测试、有 README，**生产代码零调用** |
| `belongsTo(code, namespace)` | 写好，注释称其为「子应用不能声明宽松码蹭可见性的**唯一防线**」，**零调用** |
| `$all` 扁平清单（注释写明「注册到平台时上报用」） | **无人消费** |
| 服务目录接收字段 | **不存在**——`grants` 是反方向（平台授予服务），`perm_code` 只是菜单入口的单个要求码 |

同时授权界面也够不着：`getGrantableCodes()` 从**前端静态菜单树**推导资源，
子应用的码根本进不了那个列表。

## What Changes

- **应用声明自己的权限**：平台与各子服务各自调用 `definePermissions` 声明
  `{ 资源: [动作] }` 与每个资源的用途，声明文件与实现同库同版本、过 code review
- **子服务注册时上报**：把 `$all` 与资源描述随注册请求提交；平台用 `belongsTo`
  校验每个码都在该服务自己的 namespace 下，越界即拒绝注册
- **服务目录新增字段**存这份清单（不动 `grants`，两者是不同的线）
- **授权界面的资源清单改为汇总**：平台声明 + 各子应用上报，取代当前从前端静态菜单推导
- **`permissions.registry.json` 降级**：`resources[]` 由声明产生，文件只保留
  namespace 归属与「无后端代码」的例外条目（如 `demo-activity`）
- 新增 `perm:sync` 工具：`--check`（CI 对账，声明与实际用法不一致则红）与
  `--write`（本地生成 diff）。**不提供自动同步**——声明必须是权威而非代码的镜像

不改的：`op_sys_role_menu` 的表结构、判定语义、超管 `['*']`、服务目录 `grants`。

## Capabilities

### New Capabilities
- `permission-declaration`: 应用如何声明自己的权限、如何上报给平台、平台如何校验归属并
  落库，以及「声明是权威、工具只对账不自动改」这条边界

### Modified Capabilities
- `permission-codes`: 两条 Requirement 的事实来源变了——「资源必须登记」从手工维护
  `permissions.registry.json` 改为由应用声明产生；「授权界面以资源为单位」的资源清单
  从前端静态菜单改为声明汇总，因而首次覆盖子应用资源

## Impact

- `packages/permission` — `definePermissions` 首次被生产代码调用；可能需要让 spec 支持
  每个资源带 `purpose`
- `packages/optimus-api` — 新增平台自身的声明文件；服务注册接口增加清单校验与落库；
  新增一次 migration（服务目录加字段）
- `packages/partner-service` — 新增自己的声明文件并在注册时上报
- `packages/optimus-ui` — `getGrantableCodes()` 数据源从静态菜单改为接口
- `scripts/` — 新增 `perm:sync`；`check-perm-codes.mjs` 的登记层改为对账声明
- `permissions.registry.json` — 结构缩减

**排序**：本变更是 `permission-model-gaps` 缺口 ①（通配码落库）的**前置**。
展开 `资源:*` 需要知道「这个资源有哪些动作」，而那个答案只有声明能给。
先做声明、再做展开，否则展开的输入是猜的。
