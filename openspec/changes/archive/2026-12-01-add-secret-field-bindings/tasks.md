# Tasks

## 1. 数据与权限底座

- [x] 1.1 新增平台库迁移：`op_secret_binding` 表与 `op_secret.owner_type / owner_id` 归属列；在 SQLite、PostgreSQL、MySQL 各从空库执行并升级已有库，确认唯一索引与重跑无待执行项。
- [x] 1.2 登记权限码 `platform:secrets:bind` 并用于绑定选项路由守卫；运行权限对账，确认无"有码无路由"，且该码不能访问分组清单、键详情、写值与轮换路由。
- [x] 1.3 实现 `SensitiveString` 与日志脱敏 formatter；单测覆盖 `toString`、`JSON.stringify`、模板字符串、`console.log`/inspect 均输出 `[REDACTED]`，仅 `reveal()` 返回明文。

## 2. 服务端入口

- [x] 2.1 实现 `optionsFor` / `bind` / `unbind`：校验环境、业务范围与专用归属，直接输入走专用分组 + 归属列并同事务 upsert 绑定；单测覆盖环境不匹配、范围外密钥被拒、专用密钥对其他资源不可见、替换绑定与审计不含值。
- [x] 2.2 实现 `resolveBinding`：校验调用方等于 owner，按绑定取该环境生效值并返回 `SensitiveString`；单测覆盖跨资源调用被拒、无绑定、环境值缺失均以稳定错误码失败并审计。
- [x] 2.3 删除键、删除分组、停用值版本前检查绑定表（过渡期同时扫描未迁移模块的旧引用列），被引用时拒绝并返回使用方；实现按密钥反查使用方；单测覆盖多使用方与解除绑定后可删除。
- [x] 2.4 新增管理 API：`GET …/bindings/options`、`PUT …/bindings`、`DELETE …/bindings`，均不返回值；用路由快照核对不存在任何解析路由，应用身份请求解析无可用入口。

## 3. 后台通用组件

- [x] 3.1 通过 shadcn CLI 添加 `command` 与 `popover`，确认 `check:ui` 不报告原生控件。
- [x] 3.2 实现 `<SecretField>`（搜索、选择、无匹配"新增 `<输入>`"、显示绑定与环境、更换与清除），删除 `secret-picker.tsx`；Admin 单测覆盖三种交互与键盘导航。
- [x] 3.3 密钥管理页新增"使用方"视图与"提升为共享"操作（要求 `platform:secrets:write`，进入审计）；单测覆盖专用密钥标注与提升后出现在其他资源可选项。

## 4. 消息中心迁移

- [x] 4.1 实现启动数据迁移：读取连接与 Hook 的旧凭据引用，字面值生成专用密钥并绑定，`{secretId}` 直接绑定，随后删除旧列；缺加密密钥时以明确错误中止启动；在已有体验库备份上验证迁移前后可解析的值一致。
- [x] 4.2 连接、回执与 Hook 服务改为 `resolveBinding`，删除 `messagingOwner` 与保留分组前缀逻辑；回归消息中心现有测试（试发、验签、轮换、跨连接拒绝）。
- [x] 4.3 消息中心凭据与回执弹窗改用 `<SecretField>`；用 Edge 验收"选已有 → 试发"、"输入新值 → 试发"、"更换 → 旧连接仍读到旧值直到重新绑定"。

## 5. 验收与文档

- [x] 5.1 端到端：同一 `secret` 字段先选已有密钥执行一次发送，再输入新值执行一次；重新打开页面均显示绑定，密钥管理能反查使用方，删除被引用密钥被拦截，日志与审计中无明文。
- [x] 5.2 更新密钥管理与开发者接入文档（组件用法、三个入口、`platform:secrets:bind` 边界、第三方应用不接触明文），运行 `pnpm check:docs`。
- [x] 5.3 升级本地体验站并人工验收消息中心凭据配置与发送记录；记录复跑命令与证据。

## Workflow follow-up

- 同步规格时更新 `add-message-center` 变更中 `notification-management` 的"选择已有密钥或输入新值"场景，改为引用 `secret-field-bindings`。
- 第二批迁移另开变更：`code-source`、`deploy-target`、`repositories/storage`、`oss/storage`、`auth-connection` 的凭据引用迁入绑定表，完成后移除过渡期旧列扫描。

## 验收记录（2026-12-01）

- **自动化**：绑定迁移在 SQLite / PostgreSQL 15 / MySQL 8.0 的空库与升级路径通过；消息中心旧凭据迁移（字面值 → 资源专用命名密钥并绑定，`{secretId}` → 直接绑定，旧 JSON 密钥与旧列删除，缺密钥时中止启动）三库通过。`SecretsService` 绑定测试覆盖环境不匹配、范围过滤、专用/共享可见性、替换绑定、删除保护、使用方反查、提升为共享、权限分离；`SensitiveString` 覆盖 toString / JSON / 模板 / inspect / 日志脱敏；消息中心、部署、Setup 集成回归通过（Core 40 套 116 项定向用例，含 `setup.sqlite-integration` 15 项）。Admin 82 项测试通过，`tsc` 无错误；`check:perm-codes`、`check:perm-sync`、`check:docs` 通过。
- **浏览器端到端**（隔离实例，Edge headless，脚本与截图在 `.dev/payload-experience/closeout/secret-bindings/`）：登录 → 创建共享密钥 → 新建 Resend 连接 → 「配置凭据」里搜索并选用 `e2e-bindings/SHARED_KEY` → 保存后重开显示 `e2e-bindings/SHARED_KEY · default · vN` → 输入新值 `re_e2e_new_…` 就地新增并保存 → 重开显示 `message-connection-<id>/apiKey · default · v1` → 通用绑定清单路由可查 → 密钥管理显示归属与使用方 → 删除被引用密钥返回 `409 SECRET_IN_USE` 并列出使用方 → 页面删除按钮弹窗提示且禁用确认。审计表只有 bind / resolve / delete-blocked 等事件，Core、Admin 容器日志与审计中无明文。
- **体验站**：镜像 `mosaic/local-core:secret-bindings-20261201`、`mosaic/local-admin:secret-bindings-20261201` 已切换（`closeout/images.json`），升级前两个数据库备份在 `closeout/secret-bindings/backup.*/`。启动迁移把 Resend 与阿里云两条连接的凭据迁入绑定表，旧 JSON 密钥与旧列已清除；用体验站自身密钥核对三条凭据可解密。登录页与首页 200；`zone-content` 容器在此前已处于停止状态，本次未改动。
- **过程中修复**：回执入口在事务内调用走 SQLite 串行队列的 `require()` 会死锁，改为传入事务 manager；BFF 提交新值时把 `{ value }` 转为字面字符串再交给消息中心接口。`tsc -p` 被 fast-check 类型声明里的既有语法错误挡住而不做语义检查，本次用排除测试文件的临时配置做完整类型核对。
