# Proposal

## Why

当前裸路径按全站解析，子应用必须知道部署前缀或显式传 local。店铺改域名、共享菜单和多个安装实例使同一个路径可能指向不同业务。官方应用还依赖脚本和专用向导，SDK 标识分散在多个命名空间。目标是让应用声明稳定入口，让管理员掌握公开位置，让消费者在切换版本时知道需要迁移的契约。

## What Changes

- **BREAKING** Mosaic 导航中的裸根路径相对当前挂载，主站根使用 `mosaic://`（等价接受 `mosaic:///`），跨应用使用 `mosaic://入口名/路径`。原生 URL、旧字面菜单、敏感回调维持原契约。
- 按安装实例复用 Page Zone 与首选映射，增加稳定入口绑定和按需隐藏逻辑路径，限制路径易主和错误回退。
- **BREAKING** 导航切换稳定后，单独将官方 MF 发布方和能力 ID 迁至 `mosaic.*`。第三方命名及授权边界不变。
- 统一 Blog、Commerce 和外部应用的声明与生命周期视图，修复存储隔离、路由校验差异和店铺开通中断的可恢复性。

## Capabilities

### New Capabilities

无。沿用现有页面目录、Shell 与 MF 发行机制。

### Modified Capabilities

- `shell-sdk-composition` — 挂载上下文、导航语义和启动依赖。
- `c-end-page-namespace` — 稳定入口、保留前缀与归属校验。
- `portal-content-rendering` — 菜单绑定、共享品牌和语言能力。
- `capability-module-management` — 官方能力预留与独立切换。
- `client-sdk` — 独立存储及内容能力契约。
- `blog-sdk-login-dialog` — 登录能力引用。
- `deploy-platform-blog-example` — 示例的语言能力引用。
- `i18n-public-read` — 词条能力引用。
- `public-locale-preference` — 语言 SDK 引用。
- `federated-capability-loading` — 运行时领域能力引用。
- `gateway-scope-routing` — 注册和分发采用相同保留词判断。
- `subapp-manifest` — 声明、实例和入口归属。
- `service-ops-workspace` — 识别生效状态和依赖。
- `optional-content-blog` — 可选页面与资源按 V2 接入。
- `commerce-app-management` — 实例绑定、权限与失败恢复。

## Impact

涉及 Core、Portal、Admin、Shell、站点组件、SDK、官方及外部消费方、应用声明、构建和升级记录。先清点菜单、调用者、回跳依赖与既有保留词冲突。两次切换分别演练回滚。详见[目标契约与迁移表](../../../../docs/public-build/MOSAIC_APPLICATION_ENTRIES.md)。
