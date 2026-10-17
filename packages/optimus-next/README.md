# Mosaic Portal

服务端 Web 入口，不包含站点页面、React Provider、业务 SDK 默认实例或数据库模型。参考应用在 [mosaic-site](../mosaic-site/README.md)，无头基座在 [Shell](../shell/README.md)。包名为 `@mosaic-base/portal`；源码目录 optimus-next 暂按现有仓库布局保留。

Portal 将 `/api/*` 和已登记 Zone 交给 Core Gateway，保留二进制请求、压缩/流响应、状态、响应头和多条 Set-Cookie。Zone 使用当前服务目录，不按业务逐条写路由。Auth 续期在可写响应边界执行，更新后的 Cookie 同时交给本次页面渲染和浏览器；实际身份验证/签发仍由 Core 执行。

Zone 的 GET/HEAD 页面同样先经过续期交接，再由 Gateway 剥离 refresh Cookie 并转发；Notes 等业务后端只验证当前 access 会话。API 和写请求不执行隐式续期或重放，退出/吊销后的写入由后端拒绝。

## 页面组合

默认入口通过 Next 官方 custom server API 托管独立参考站点的已构建产物。页面/SSR/语言 URL/SEO/导航仍归站点包，Portal 只调用 renderer。也可设置 `MOSAIC_SITE_URL` 转发到独立站点进程，或在 `createPortal({render})` 中提供自己的页面处理器。Portal 的核心 `server.ts` 不导入参考站点或 Next。

默认组合复用一个进程与 8086 端口，不额外要求站点容器。独立站点监听 8184 时应通过 Portal 访问同源 API。Next standalone 输出不能用于这个 custom server 组合；生产打包按实际依赖闭包复制 Portal 和站点构建。

## 构建与启动

源码开发先按[参考站点说明](../mosaic-site/README.md)构建MF、登记映射和配置身份。标准Compose由Core部署入口创建默认配置并通过独立只读卷交付服务自身身份；不要求向Portal分发主密钥。运行：

```sh
pnpm --filter @mosaic-base/portal build
pnpm --filter @mosaic-base/portal start
```

| 变量 | 内容 |
| --- | --- |
| `MOSAIC_API_URL` | Core 绝对 API 基址，例如 http://127.0.0.1:8084/api |
| `MOSAIC_APP_ID` | 应用映射 ID，默认 mosaic-site |
| `MOSAIC_SERVICE_KEY` | 该应用 owner 服务，必须显式获得 shell-config:read |
| `MOSAIC_SERVICE_IDENTITY_SECRET` / `MOSAIC_SERVICE_IDENTITY_SECRET_FILE` | 服务自身派生密钥或专属只读文件；Compose自动使用后者，Zeabur通过受保护环境提供前者 |
| `OPTIMUS_INTERNAL_CALL_SECRET` | 现有内部 Zone 目录专用凭据，与 Core 一致，仅用于目录请求 |
| `MOSAIC_SITE_URL` | 可选，外部页面 renderer 的 origin；不设则组合参考站点 |
| `PORT` / `MOSAIC_LISTEN_HOST` | 默认 8086 / 0.0.0.0 |

不要使用平台主密钥作为服务身份。`/api/health` 只报告 Portal 存活；站点或 Core 的功能验收分别执行。配置在安装完成后的实际使用中读取；安装前的健康检查不需要取得领域SDK。Node首次成功加载后采用当前进程配置，后台改映射后重启对应宿主。

## 验证

```sh
pnpm --filter @mosaic-base/portal test
node packages/mosaic-site/scripts/acceptance.mjs
```

第二条使用独立临时 Core、SQLite、用户和文件，见参考站点的前置构建说明，不连接体验数据库。
