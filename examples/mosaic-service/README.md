# Mosaic 微服务接入示例

这是独立 Node 后端和管理页，数据属于示例进程，不读取平台数据库。提供 health、真实进程指标、manifest、自身幂等安装和受保护的记录 CRUD。管理页使用 admin-embed SDK，后端使用 server-sdk 验证平台身份。

## 运行

先构建 `@mosaic-base/server-sdk`。通过受保护环境提供：

- `MOSAIC_EXAMPLE_SERVICE_KEY`：目录中的服务 key，默认 audit-demo。
- `MOSAIC_EXAMPLE_API_URL`：平台 API 的绝对地址。
- `MOSAIC_EXAMPLE_IDENTITY_SECRET`：该服务的专属派生身份密钥，不是平台主密钥。
- `PORT`：示例监听端口，默认随机空闲端口。

通过 `mx-env run --profile <profile> -- node examples/mosaic-service/server.mjs` 启动。目录登记为独立服务，授权 auth:introspect，为 scope 设置 admin/internal target。入口权限使用该服务 manifest 的 records:read，写记录需要 records:write。安装由平台固定路径触发，不能用它修改平台授权。

`MOSAIC_EXAMPLE_FAIL_INSTALL=true` 仅用于验收失败重试；正式演示默认安装成功。示例记录存于内存，停止进程后清空，不作为生产存储方案。

嵌入管理页以 `document.baseURI` 确定 Gateway 根路径，用 SDK 握手及刷新取得短期委托身份；API 不依赖父页面 Cookie。支持宿主语言/主题的即时通知，后端实时自省并分别检查 records:read/write。协议详见 [admin-embed](../../packages/admin-embed/README.md)。

身份刷新失败时示例显示重试提示，不留下未捕获的Promise拒绝。此示例用于验证管理子应用协议；应用自有数据持久化、客户前台和独立业务迁移由接入应用负责，不能把内存CRUD视为数据库方案。
