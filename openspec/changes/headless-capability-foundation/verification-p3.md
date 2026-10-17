# P3：Auth MF与用户生命周期验收

日期：2026-10-17。基准e1979a4及本阶段工作区，最终代码提交由Git追溯。范围为P3/A07–A08；P4站点、P5 Zone与P6部署未完成，不由此记录替代。

## 交付与边界

- AuthSDK提供真实browser/node MF，分端manifest均使用`./sdk`。工厂复用当前AuthClient/ServerAuthClient，通过显式注入HTTP处理平台信封；不构造默认HTTP/Auth副本。Node只暴露请求级只读身份SDK。
- AuthUI要求显式client（bootstrap/SSR可为null），产物不引入AuthSDK实现。当前旧参考站点的实例所有权移到应用自身，供P4迁移；未宣称整个站点已经使用Shell。
- browser MF的Auth领域适配器负责校验身份、订阅失效、释放旧Shell/SDK与按应用/旧用户清缓存。同用户续期/重启和公共偏好保留；unavailable隐藏私有UI并允许恢复，不当作退出。旧请求结果、订阅与迟到Shell不会重新进入已结束上下文。
- SSR在可写响应边界通过选定Node MF执行续期，将多条Set-Cookie交给浏览器，并把更新后的Cookie传给同一次SSR；公开词条/页面不携带身份。通用HTTP不自动续期或重放写操作。
- Core只从部署变量MOSAIC_AUTH_PROVIDER_MF选择Node扩展。完整Driver与配置适配器通过导出/范围和既有success/expired/replay suite后注册；运行Connection或普通MF配置不能下载Auth代码，不替换现有认证内核。

## 实际检查

| 检查 | 结果/证明范围 |
| --- | --- |
| AuthSDK测试 | 30通过；含旧认证回归、MF传输、SSR Cookie交接、旧异步结果、双用户/跨应用缓存、取消与unavailable恢复 |
| AuthUI构建/SSR检查 | 通过；无window、显式实例、选定实例覆盖过时SSR身份、现有表单/展示契约保持 |
| Shell测试 | 7通过；作用域、取消/迟到结果、释放、HTTP错误与无写重试 |
| Core MF Loader/Registry | 2套件7通过；缺选择零加载、错误配置、重复/范围/导出、敏感身份和失败suite拒绝 |
| 既有认证集成 | 4套件20通过；HTTP/SQLite、身份目录、Provider运行时与资源策略 |
| Core生产源码编译 | `tsc -p tsconfig.build.json`通过；没有改变数据库模型/迁移 |
| 最小Next production | 构建/类型通过，真实Node MF与SSR/CSR运行；AuthUI与Auth MF独立交付 |
| 旧Portal | 类型检查、12个共享文档示例编译通过；不代表全站浏览器验收 |
| P3隔离端到端 | 8组通过，真实Core/SQLite、Setup、管理员来源配置、本地密码凭据及MF Driver事务/Session |
| P1/P2回归 | 16组通过；后台替换、新能力/双应用、公开/Node授权与Core/宿主重启保持 |
| 静态门禁 | check:sdk-usage、check:legacy-client-auth、check:packages、check:docs、OpenSpec严格校验、git diff --check通过 |
| 安装 | pnpm实际生成锁文件，frozen-lockfile安装通过；不手工整理依赖块 |

主要命令（仓库根）：

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/auth-ui build
pnpm --filter @mosaic-base/auth-ui test
pnpm --filter @mosaic-base/shell test
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --runTestsByPath src/system/client-auth/providers/__tests__/auth-mf.loader.spec.ts src/system/client-auth/providers/__tests__/auth-provider-registry.service.spec.ts
pnpm test:auth-integration
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
node examples/mosaic-shell/scripts/build-auth-test-mf.mjs
node examples/mosaic-shell/scripts/auth-acceptance.mjs
node examples/mosaic-shell/scripts/acceptance.mjs
pnpm --filter @mosaic-base/portal exec tsc --noEmit
pnpm --filter @mosaic-base/portal check:doc-examples --compile-only
```

基础Shell/词条MF、Core及P2后台验收产物的前置构建见[示例说明](../../../examples/mosaic-shell/README.md)。Node22.22.1、pnpm9.15.4、Next16.3.8、React19.2.3与当前锁文件。Core完整`tsc --noEmit`曾失败：测试依赖fast-check的types57包含const类型参数，Core当前TS4.x无法解析；生产源码编译和以上定向测试通过，未宣称全库类型/测试均通过。

## A07真实流程

1. 临时Core执行实际Setup/管理员登录；通过当前sources API创建内置密码来源并绑定发布到default-client，使用随机密码建立两个真实用户。
2. 生产Next公开页即使映射Auth也不发Auth请求；A/B/匿名并发进入/auth，Node原始输出与browser选定实例读取各自身份，实际请求MF remoteEntry/chunk。
3. 使用该临时Core真实会话签发器将A的access Cookie重新签为过期，保留有效refresh。页面请求经Node MF续期，同次SSR识别A，响应包含两条HttpOnly Set-Cookie；会话续期保留A缓存和公共偏好。
4. A标签页退出；另一标签页收到仅失效信号并向Core重读，两页旧认证身份及过时SSR身份退出可见区域。旧用户缓存清除，公共theme保留，B独立会话保持。
5. 保留页面调用受保护标识API被拒绝。选定AuthUI真实密码登录后两页重新校验到同一稳定userId；失效/撤销后续期不能恢复认证。跨源写请求被同源代理拒绝。

## A08受控Provider

独立Node MF测试Driver由部署选择加载，并在真实来源目录出现。Config/Inspection与Runtime同时接入当前Registry，真实Core事务完成后平台签发Session，其userId为平台UUID而非上游subject；再次登录解析到同一userId。

已拒绝：重复完成事务、过期签名证明、错误Connection范围、无效签名、含凭据原文的身份输出、事务开始后来源停用。来源按显式revoke停用后旧Session与受保护读取也被拒绝；返回/文档不含敏感输出。未部署Driver及Connection内entry不能触发额外MF请求，测试Provider不在browser public制品中。

这些上游证明由本地随机测试签名键生成，只用于受控测试，不是生产供应商身份或真实云授权验收。Driver默认不加载；P3不交付版本兼容、依赖求解、完整性或发布治理。

## 数据、截图与后续

两组脚本各自创建临时SQLite/本地媒体/日志/进程，忽略工作区.env，结束只清自己的资源。没有修改体验数据库、账号、现有会话、上传文件或本机密钥。管理验证码使用已有隔离测试机制；客户密码凭据、认证事务与平台Session为实际实现。

忽略目录examples/mosaic-shell/artifacts/auth-p3包含verification.json、匿名登录/桌面/390px截图；截图已查看，窄屏无整页横向溢出，按钮有间距，退出后不显示旧SSR身份。P1/P2结果仍在同级artifacts；生成制品不进入Git。

下一阶段从[4.1](tasks.md#4-p4参考站点与portal职责迁移)开始：独立参考站点/服务端Portal拆分，再迁移站点/内容MF、文档/媒体与真实页面。阶段进度19/36，主变更继续执行，不归档。
