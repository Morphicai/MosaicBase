# Minimal Mosaic Shell application

独立Next消费应用，SSR/浏览器通过真实MF读取Core词条，页面不直接导入领域SDK实现。公开页面只消费HTTP与词条，无Auth请求；可选/auth页面消费映射的Auth与storage。样式属于应用示例。

## Build

仓库根执行，Node/pnpm版本沿用根package.json：

```sh
pnpm install --frozen-lockfile
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/auth-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
```

只将browser MF复制到public；Node制品由独立loopback源或内部制品地址提供。Next页面/RSC本地构建，MF交付SDK。

## Local integration

1. 在已初始化Core中建立namespace portal和相对键greeting，维护中英词条；也可用MOSAIC_SHELL_NAMESPACE选择其他已有namespace。
2. 执行`node examples/mosaic-shell/scripts/serve-node-mf.mjs`，记下Node MF loopback地址。构建同时提供默认词条MF和示例自定义MF，两者都调用真实Core。
3. 在后台“服务 → MF 与应用”登记browser/node分端模块：Shell `./runtime`、HTTP `./http`、词条 `./sdk`。browser manifest来自本应用`/mf/shell/`、`/mf/i18n/`、`/mf/custom/`；node来自步骤2相同路径。地址末尾均为mf-manifest.json。
4. 为本应用登记所属服务并显式授予shell-config:read，创建应用的分端Shell/能力映射（platform.http、i18n.messages）。服务派生密钥由部署者按现有服务身份机制提供，不能在MF表单中填写或发送到浏览器。
5. 给应用进程提供下表配置，再执行`pnpm --filter @mosaic-base/shell-example start`，打开本地8182；dev命令同端口。缺配置/权限时启动失败，不回退到写死的默认映射。

| 变量 | 内容 |
| --- | --- |
| `MOSAIC_SHELL_API_URL` | Core绝对API基址，本地如http://127.0.0.1:8084/api，不传浏览器 |
| `MOSAIC_SHELL_APP_ID` | 后台配置的应用ID，默认shell-example |
| `MOSAIC_SHELL_SERVICE_KEY` | 与该应用owner一致的已登记服务key |
| `MOSAIC_SHELL_SERVICE_IDENTITY_SECRET` | 服务自身派生密钥，仅服务端通过受保护配置注入，不放公开变量/MF地址 |
| `MOSAIC_SHELL_NAMESPACE` | 词条namespace，默认portal |
| `MOSAIC_SHELL_NODE_MF_PORT` | 可选，Node源监听端口；省略使用随机可用端口 |

访问`/`或`/?locale=zh-CN`。SSR区为本次请求快照，浏览器初始复用该数据，切换语言实际调用SDK；Clear cache and reload只刷新浏览器区，SSR在下次请求更新。

Node在启动时用服务身份/grant/owner读取正式bootstrap，并保存同批browser投影；SSR刷新后的首次水合继续使用该投影。“Restart application”显式读取最新browser配置，Node端更新须重启宿主。纯浏览器启动可直接读取公开bootstrap。没有发布快照/版本检查或热替换，没有默认站点导航或业务表。可选/auth示例使用真实平台身份，配置方法见下节。

## Optional Auth example

给同一应用配置browser/node `auth.client` → `/mf/auth/mf-manifest.json` 的 `./sdk`（Node地址仍来自内部MF源）。browser额外选择 `platform.storage` → Shell `./storage`。在管理后台为 `default-client` 项目配置、启用并发布内置用户名密码来源，按项目策略注册自己的测试用户；没有通用账号/密码。重启Next后打开 `/auth`。

页面用每请求Node Auth SDK输出服务器身份，再用选定browser实例接续；AuthUI只接收该实例。退出/切换身份重新建立Shell，清旧用户缓存，保留当前应用公共偏好。续期只在 `/auth` 的可写Proxy边界执行，返回的Cookie同时交给本次SSR和浏览器。Auth API代理保留多条Set-Cookie并验证写入Origin。公开 `/` 及词条代理不携带用户凭据，也不调用Auth。

认证适配器/身份范围和失败处理见[AuthSDK](../../packages/auth-sdk/README.md)。[Mosaic Site](../../packages/mosaic-site/README.md) 是基于 Shell 的默认主站；本工程只演示最小接入，不承载官网页面。

## Isolated acceptance

Core需有与当前源码对应的编译产物，可先执行其build；已有全库类型债，不能以emit视为无类型错误。脚本复用实际AppModule、迁移、守卫和已有隔离host，**不要启动旧test目录的全量E2E或连接真实MySQL/对象存储**。

```sh
node examples/mosaic-shell/scripts/acceptance.mjs
```

验收创建独立Core/SQLite、Node MF、Next production消费者及后台，执行Setup/管理员登录、真实词条API、后台登记/替换、新能力、只读拒绝、分端授权、启停和Core/宿主重启。结束关闭自建进程并移除临时SQLite/媒体/日志。Core忽略本机.env，只生成本次测试凭据，管理员登录执行真实保护策略；无固定验证码和登录旁路。不修改体验库/账号/媒体。

后台验收需先使用独立输出目录构建，避免覆盖日常开发产物：

```sh
MOSAIC_ADMIN_OUTPUT_DIR=.next/federation-p2 pnpm --filter @mosaic-base/admin build
node examples/mosaic-shell/scripts/acceptance.mjs
```

新配置表的MySQL验证另使用一次性mysql:8.4容器（需Docker及该镜像），脚本生成临时凭据、不打印其值，结束删除容器和卷：

```sh
node examples/mosaic-shell/scripts/mysql-acceptance.cjs
```

只证明新迁移/配置服务的MySQL行为，不证明整个Core/MySQL生产组合。

结果和桌面/390px截图输出至忽略的artifacts目录，覆盖分端资源、Node登记别名、真实更新、语言竞争、503恢复和水合。类型检查另执行：

```sh
pnpm --filter @mosaic-base/shell-example typecheck
```

覆盖契约扩展与错误方法/未知能力拒绝。主站、Notes业务和生产组合分别已有[验收记录](../../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md)；仓库外制品与公网部署仍需独立验收。


Auth/MF验收使用另一组临时SQLite、账号和会话：

```sh
pnpm --filter @mosaic-base/core exec tsc -p tsconfig.build.json
node examples/mosaic-shell/scripts/build-auth-test-mf.mjs
node examples/mosaic-shell/scripts/auth-acceptance.mjs
```

脚本验证真实本地密码注册/登录、SSR/续期Cookie、双用户/匿名、跨标签退出、受保护API拒绝、旧用户缓存清理，以及部署选定的Node MF Driver进入真实Core事务/Session。测试Driver由独立Node MF构建，默认部署不选择它；其签名证明是本地测试上游，不能当作真实云供应商验收。脚本只向隔离Core注入随机测试签名键，结束清理自己的数据库/媒体/进程，不读取体验环境密钥。验收结果与截图写入 `artifacts/auth-p3`；该目录不进入Git。
