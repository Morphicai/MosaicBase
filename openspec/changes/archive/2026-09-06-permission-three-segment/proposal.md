## Why

**权限模型现在没有闭环，缺的就是这一步。**

一期建了 `@optimus/permission`（39 个测试、零运行时依赖），二期把菜单改成声明
`requires`。但那个包**至今零消费点**：

```
grep -rn "@optimus/permission" packages/ --exclude-dir=node_modules
  → 除 packages/permission 自身外，0 处
```

原因是它只认三段码，对存量扁平码 fail-closed —— 连超管都不行：

```
matches("ContentManagement", "ContentManagement")  → false
matches("*",                 "ContentManagement")  → false
```

于是判定逻辑仍是**三份各写各的**：optimus-api 的 `UnifiedAuthGuard`、
partner-service 的 `IntrospectAuthGuard`、optimus-ui 的 `canAny`。
二期只把 UI 侧原本的两份（菜单／路由）合成一份，从 4 份变 3 份。

同时缺一整个维度。当前的码只能表达"能不能碰这块业务"，
**无法表达"能看不能改"**——给了 `OrderManagement` 的人既能看也能删。
`docs/PERMISSION_GUIDE.html` 里写着"被问到能不能只读时，正确回答是目前还不行"。
`action` 段就是那个缺失的位置。

## What Changes

**22 个扁平码 → `namespace:resource:action` 三段码**，覆盖 166 个管理端端点。

### 命名空间（按已定稿设计，见 PERMISSION_MODEL §05）

- `platform` —— 平台自有资源（optimus-api）
- 业务服务 —— **与服务目录的 key 绑定**，登记时确定

| 旧码 | 新码 | 端点数 |
|---|---|---|
| `ContentManagement` | `platform:content:*` | 40 |
| `DataCollections` | `platform:dictionary:*` | 11 |
| `Files` | `platform:file:*` | 11 |
| `PermUsers` | `platform:user:*` | 9 |
| `DocumentManagement` | `platform:document:*` | 8 |
| `PermRoles` | `platform:role:*` | 8 |
| `ContentShortLink` | `platform:short-link:*` | 7 |
| `I18nManagement` | `platform:i18n:*` | 7 |
| `FormManagement` | `platform:form:*` | 6 |
| `ServiceOps` | `platform:service:*` | 6 |
| `ConfigCenter` | `platform:contact:*` | 5 |
| `DatabaseBackup` | `platform:backup:*` | 5 |
| `OperationLog` | `platform:operation-log:*` | 5 |
| `AgentConsole` | `platform:agent:*` | 3 |
| `OrderManagement` | `platform:order:*` | 3 |
| `Appointment` | `platform:appointment:*` | 2 |
| `RewardClaimRecord` | `platform:reward-claim:*` | 2 |
| `ActivityCenter` | `platform:activity:*` | 1 |
| `PermissionManagement` | `platform:permission:*` | 1 |
| `PartnerManagement` | `partner-service:partner:*` | 16 |
| `ExternalTaskReview` | `partner-service:external-task:*` | 5 |
| `PartnerDataManagement` | `partner-service:cache:*` | 1 |
| `DemoActivity`（仅服务目录 permCode） | `demo-activity:app:*` | — |

### action 段：按 HTTP 方法推导

`GET → read`，其余 → `write`。已扫出**仅 3 个例外**需手工覆盖
（`POST /document/getAppResource`、`getAppLatestResource`、`getResById/:id`
是读操作用了 POST）。86 个 GET / 80 个非 GET。

> 用启发式推导 + 显式覆盖，而不是 166 个逐一决策：错的方向是**偏严**
> （把读误判成写 = 只读角色少一个功能），不会开口子。且这批判断有测试兜底。

### 行为保持不变

**角色拿到的是通配码**（`platform:content:*`），不是具体动作。
所以现有三个角色的能力**一点不变**——通配匹配 read 也匹配 write。
"只读"从此**可表达**，但本期不新建任何只读角色。

### 接入 `@optimus/permission`

三处判定改为调用同一个 `matches` / `canAny`：

- optimus-api `UnifiedAuthGuard`
- partner-service `IntrospectAuthGuard`
- optimus-ui `canAny` / `canAccessRoute`

超管的 `['*']` 从**一处特判逻辑**变成通配规则的一个特例，判定路径少一条分支。

## Impact

- `packages/optimus-api/src/**/*.controller.ts` —— 约 100 处 `@Perm`
- `packages/partner-service/src/**/*.controller.ts` —— 约 22 处
- 两个 `AuthGuard` + `optimus-ui/src/constants/routes.js`
- `SYSTEM_ROUTES` 的 `requires`（28 处）
- 种子 SQL：`op_sys_role_menu` 全部行 + `op_sys_service_registry.perm_code`
- dev 库需同步（一次性 UPDATE，可脚本化）

**不做兼容层。** 项目未上线，已确认。不写"扁平码也认"的过渡逻辑——
那正是二期推迟接入的原因，留着它这一期就白做了。

## 完成判据（"闭环"的定义）

1. `@optimus/permission` 有 **≥3 个消费方**，三处判定不再各写各的
2. 代码库里**不存在扁平码**（一条静态检查钉住）
3. 二期那套一致性断言**仍然全绿**——证明行为没变
4. 有一个测试证明**只读角色可表达**（给 `platform:content:read`，能进列表、写接口被拒）
