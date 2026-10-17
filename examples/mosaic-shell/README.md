# Minimal Mosaic Shell application

独立Next消费应用，SSR/浏览器通过真实MF读取Core词条，页面不直接导入领域SDK实现。默认只选HTTP与词条，没有storage/Auth。样式属于应用示例。

## Build

仓库根执行，Node/pnpm版本沿用根package.json：

```sh
pnpm install --frozen-lockfile
pnpm --filter @mosaic-base/shell build:mf
pnpm --filter @mosaic-base/client-sdk build:mf
pnpm --filter @mosaic-base/shell-example build
```

只将browser MF复制到public；Node制品由独立loopback源或内部制品地址提供。Next页面/RSC本地构建，MF交付SDK。

## Local integration

1. 在已初始化Core管理端建立namespace portal和相对键greeting，维护中英词条；也可用MOSAIC_SHELL_NAMESPACE选择其他已有namespace。
2. 执行`node examples/mosaic-shell/scripts/serve-node-mf.mjs`，记下Node MF loopback地址。
3. 给应用进程设置下表配置，执行`pnpm --filter @mosaic-base/shell-example start`，打开本地8182；dev命令使用同一端口。

| 变量 | 内容 |
| --- | --- |
| `MOSAIC_SHELL_PUBLIC_URL` | 浏览器应用origin，本地如http://127.0.0.1:8182 |
| `MOSAIC_SHELL_NODE_MF_ORIGIN` | 步骤2的内部制品origin，不传浏览器 |
| `MOSAIC_SHELL_API_URL` | Core绝对API基址，本地如http://127.0.0.1:8084/api，不传浏览器 |
| `MOSAIC_SHELL_NAMESPACE` | 词条namespace，默认portal |
| `MOSAIC_SHELL_NODE_MF_PORT` | 可选，Node源监听端口；省略使用随机可用端口 |

访问`/`或`/?locale=zh-CN`。SSR区为本次请求快照，浏览器初始复用该数据，切换语言实际调用SDK；Clear cache and reload只刷新浏览器区，SSR在下次请求更新。

P1配置来自明确启动参数；P2接入后台bootstrap后移除此临时接线，不形成自动后备。没有注册/登录、默认导航或业务表。

## Isolated acceptance

Core需有与当前源码对应的编译产物，可先执行其build；已有全库类型债，不能以emit视为无类型错误。脚本复用实际AppModule、迁移、守卫和已有隔离host，**不要启动旧test目录的全量E2E或连接真实MySQL/对象存储**。

```sh
node examples/mosaic-shell/scripts/acceptance.mjs
```

验收创建独立Core/SQLite、Node MF和Next production进程，执行Setup/管理员登录、真实词条管理API、SSR/CSR及故障恢复；结束关闭自建进程并移除临时SQLite/日志。Core忽略本机.env，只生成本次测试凭据。验证码使用既有隔离测试机制，不表示production认证已验收；不修改体验库/账号/媒体。

结果和桌面/390px截图输出至忽略的artifacts目录，覆盖分端资源、Node登记别名、真实更新、语言竞争、503恢复和水合。类型检查另执行：

```sh
pnpm --filter @mosaic-base/shell-example typecheck
```

覆盖契约扩展与错误方法/未知能力拒绝。P2管理、P3认证、P4全站、P5业务与P6Docker仍按[实施计划](../../openspec/changes/headless-capability-foundation/implementation-plan.md)验收。
