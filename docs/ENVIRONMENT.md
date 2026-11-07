# 环境变量治理

## 分层

| 层 | 文件 | 作用 | Git |
|---|---|---|---|
| 可提交契约 | *.env.example | 字段说明与安全默认值 | 提交 |
| 容器部署运行 | 仓库根 `.env` | `stack.sh` 首次生成或由 `.env.cms.example` 复制，compose 注入三服务 | 忽略 |
| API 本地运行 | packages/optimus-api/.env.local | SQLite、持久 Auth cipher key、Cookie/开发服务配置 | 忽略 |
| API MySQL profile | packages/optimus-api/.env.mysql.local | 仅在显式 MySQL 启动时加载的数据库连接信息 | 忽略 |
| C 端本地运行 | packages/optimus-next/.env.local | API 地址与浏览器公开 Provider 配置 | 忽略 |
| 管理端本地运行 | packages/mosaic-admin/.env.local | 管理端规范 origin、Core 地址与会话/预览配置 | 忽略 |
| 真实 Provider E2E | .env.auth-e2e.local | 测试 origin、测试用户与浏览器公开 Supabase 参数 | 忽略 |
| Provider 预置 | .env.auth-provisioning.local | Auth0 M2M、Supabase E2E Secret Key；只创建/清理测试资源 | 忽略 |
| 项目 agent/MCP | .codex/config.toml | 仅本仓库的 Codex MCP endpoint；OAuth 凭据不写入仓库 | 忽略 |

## 本地启动

本地命令使用Node22、pnpm9.15.4与`morphix-env`。它把 `-f` 指定的配置文件注入命令环境再执行（`mx-env run --no-global -f <env文件> -- <命令>`；`--no-global` 不加载本机的全局 mx-env 配置），是开发工具而非应用运行时依赖，容器安装无需它。未安装时先执行`pnpm add --global morphix-env`并以`mx-env --version`确认（pnpm 9 报 `ERR_PNPM_NO_GLOBAL_BIN_DIR` 时先运行 `pnpm setup` 并重开终端，或改用 `npm install --global morphix-env`）。

首次从仓库根目录复制模板；已有配置直接沿用，不覆盖：

```sh
cp packages/optimus-api/.env.example packages/optimus-api/.env.local
cp packages/optimus-next/.env.example packages/optimus-next/.env.local
cp packages/mosaic-admin/.env.example packages/mosaic-admin/.env.local
```

在本地受保护编辑器里设置模板声明的秘密、规范origin与API地址。Core开发入口显式使用SQLite和memory缓存；默认存储为local。为凭据加密与账号标识查找准备各自独立的32随机字节Base64 key，保持跨重启稳定。不要把模板中的演示值当成生产配置，也不将自己的本地配置提交到Git。先按[根入口](../README.zh-CN.md#开发入口)安装依赖并构建共享包。

- 默认 SQLite：`mx-env run --no-global -f packages/optimus-api/.env.local -- pnpm dev:api`。数据库位于
  packages/optimus-api/data/optimus-api.sqlite，管理员、Realm、Connection、Credential
  密文、用户映射和会话都跨重启保留。
- 明确 MySQL：复制 packages/optimus-api/.env.mysql.local.example 为
  .env.mysql.local，填写连接信息后运行 pnpm dev:api:mysql。
- 源码C端还需[参考站点](../packages/mosaic-site/README.md#配置与启动)中的MF构建、内部Node源与应用映射/专属身份。Docker部署入口会初次创建默认配置，普通Core开发入口不隐式登记。
- C 端与管理端分别运行 `mx-env run --no-global -- pnpm dev:next` 和 `mx-env run --no-global -- pnpm dev:admin`，入口为 8086/8090；三个服务一条命令并起用 `pnpm dev:cms`（[根入口](../README.zh-CN.md#开发入口)）。共享包的首次构建见[根入口](../README.zh-CN.md)。旧 optimus-ui 不属于最小开发组合。

SQLite 的 -wal 与 -shm 是同一数据库的事务文件。重置本地数据前必须先停止 API，
然后将三个文件一起移动到备份目录；不要只删除其中一个文件。保留
AUTH_SECRET_ENCRYPTION_KEY，否则现有 Auth Credential 密文将无法解密。
存在远程存储连接时同样保留独立的`MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY`，不能与Auth密钥复用；纯local不需要该值。厂商变量只用于空实例引导，后续使用数据库加密快照。端点允许列表与本地rootId映射属于部署约束，修改后重启；具体字段见[存储配置](STORAGE.md#连接配置与稳定访问)。
本地用户名密码标识在生产环境还需要 AUTH_IDENTIFIER_LOOKUP_KEY（32-byte base64）；它仅用于
HMAC 查找指纹，不能暴露到浏览器或与 Provider 管理凭据混放。

## 不可混放的值

- 不要把 AUTH0_PROVISIONER_*、SUPABASE_E2E_PROVISIONER_SECRET_KEY 放入包级
  .env.local 或任何 NEXT_PUBLIC_* 变量。
- 不要把 Auth0 client secret、Supabase Secret Key、管理 PAT 写入浏览器配置。
- NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY 是浏览器公开值；它只能与 URL、Realm 和
  Connection key 一起放入 optimus-next/.env.local。
