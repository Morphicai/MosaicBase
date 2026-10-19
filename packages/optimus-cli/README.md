# Optimus CLI

供开发者和 Agent 调用当前 dev Gateway 的单包 CLI。Agent 自行组合 API 调用并判断业务结果；本包提供 HTTP、调用身份、Cookie 会话和脱敏输出。

## 使用

Node 22+。工作区安装后先构建依赖：

```bash
pnpm --filter @mosaic-base/auth-sdk build
pnpm --silent optimus --help
pnpm --silent optimus api call GET /api/health --json
pnpm --silent optimus auth methods --realm default-client --json
```

命令也可直接执行：`node packages/optimus-cli/bin/optimus.mjs ...`。`optimus` 是包的 bin，源码是 Node ESM，无需编译本包。新增领域命令放在 `src/commands/`，由 `src/cli.mjs` 显式注册。

## 目标与身份

| 配置 | 默认值／作用 |
|---|---|
| `OPTIMUS_CLI_ORIGIN` | `http://localhost:8084`；未配置时也可从 `OPTIMUS_API_URL` 提取 origin |
| `OPTIMUS_CLI_TARGET` | `dev`，标记调用目标 |
| `OPTIMUS_CLI_STATE_DIR` | `~/.optimus-cli`，短期本地会话目录 |
| `--as NAME` | 默认 `anonymous`；不同具名 actor 独立保存会话 |
| `--bearer-env KEY` | 为本次具名 actor 请求注入 Bearer，不持久保存该注入值 |

请求路径以 Gateway origin 为根，例如 `/api/auth/session`、`/admin/order/products`、`/internal/order/health`。API 请求不接受另一 host 的绝对 URL，也不自动跟随 302。Service Bearer 可由现有 server-sdk 签发后通过环境注入；本版没有独立的服务令牌签发命令。

具名 actor 的 Cookie／管理员登录 Bearer 保存在按 **target + origin + actor** 分开的文件里。目录权限为 `0700`，文件为 `0600`；本地会话最长保存 24 小时，并遵守服务器 Cookie 的 domain/path/secure/expiry。相同 actor 的并发命令用文件锁串行访问，等待超过 3 秒返回错误。

```bash
pnpm --silent optimus auth session --as user-a --json
pnpm --silent optimus session show --as user-a --json
pnpm --silent optimus auth logout --as user-a --json
pnpm --silent optimus session clear --as user-a --json
OPTIMUS_BROWSER_CDP_URL=http://127.0.0.1:9222 pnpm --silent optimus session import-browser --as google-user --json
```

`auth logout` 撤销 C 端平台会话；`session clear` 只清理本机 Cookie/Bearer，不代表远端 token 已撤销。进程被强制结束可能遗留同 actor 的 `.lock` 文件；确认原命令已结束后可移除该锁文件再调用。

`session import-browser` 将普通 Chrome 中当前 Gateway 的平台 Cookie 接回 CLI，并向 Gateway 核实身份；只有 `data.imported=true` 才保存新会话，验证失败保留原 actor。它不读取其它站点 Cookie，不读取后台 localStorage Bearer，也不关闭用户浏览器。CDP 地址仅允许 loopback；首版不支持已有无痕上下文。

## 请求体与 Header

```bash
pnpm --silent optimus api call POST /api/your-endpoint --as user-a --body-file ./request.json --json
# 或用 --body-stdin 接收 JSON stdin；--body-env KEY 读取已注入的 JSON 环境变量。
# --body-template FILE 将 {"$env":"KEY"} 字段替换为进程注入值，模板文件不保存 Secret。
pnpm --silent optimus api call GET /api/your-endpoint --header 'X-App-Id=sample' --json
```

支持 GET、POST、PUT、PATCH、DELETE、HEAD、OPTIONS；首版请求体为 JSON。Sensitive Header 用 `--header-env NAME=ENV_KEY`；Authorization/Cookie 由调用身份管理。上传文件和 SSE 尚无便捷命令。

## Auth 便捷调用

凭据只通过 morphix-env 注入，CLI 参数引用环境变量名称，不使用 `--password <明文>` 或 `--token <明文>`：

```bash
mx-env run --no-global -f .env.auth-e2e.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth admin-login --as admin --account-env AUTH_E2E_ADMIN_ACCOUNT \
  --password-env AUTH_E2E_ADMIN_PASSWORD --json

pnpm --silent optimus api call GET /api/auth/control/summary --as admin --json

mx-env run --no-global -f .env.cli.local -- node packages/optimus-cli/bin/optimus.mjs \
  auth password --as user-a --identifier sample-user --identifier-kind username \
  --password-env OPTIMUS_TEST_PASSWORD --realm default-client --connection username-password --json

pnpm --silent optimus auth refresh --as user-a --json
pnpm --silent optimus auth begin --realm default-client --connection google-main --as user-a --json
```

管理员正常登录仅提交账号密码，服务端要求挑战时 CLI 获取并计算真实 ALTCHA 证明，不使用固定码或环境旁路。`auth password` 复用 Auth SDK 的配置查找、begin、complete、session 流程；报告的 `calls` 保留每一步实际 HTTP 结果。`auth begin` 只发起授权并返回 URL，不代替用户完成真实 Google 登录。

## 结果与退出码

`--json` 输出 `target/origin/actor/method/path/transportOk/httpStatus/businessCode/requestId/durationMs/data/message/cookieChanges`。组合命令另含 `calls` 和 SDK `error`。输出不包含密码、token、Cookie 值；Cookie 变化只输出名称、动作和安全属性。普通密码长度策略保留；OAuth authorize URL 的公开 state/nonce 保留，回调授权码和签名 URL 的证明值脱敏。

| 退出码 | 含义 |
|---|---|
| 0 | HTTP 交换完成，包括服务器返回 4xx/5xx；检查 `businessCode`、`error` 与业务 data 判断实际结果 |
| 1 | 参数或本地会话读取错误 |
| 2 | 网络请求未完成或超时 |
| 3 | 显式 `--expect-status N` 不匹配 |

```bash
pnpm --silent optimus api call GET /api/client-user/me --as anonymous --expect-status 401 --json
```

CLI 不自动重试写操作、不自动刷新任意请求的失效身份，也不自动创建／删除业务资源。Agent 根据实际响应选择下一步；本包没有固定场景引擎和 CI 门禁。

Google 配置、Plan/Apply、真实授权、接回 CLI 与启停验证的完整调用方式见 [GOOGLE_SETUP.md](GOOGLE_SETUP.md)。

## 本地验证

`pnpm --filter @mosaic-base/cli test` 启动受控 HTTP fixture，以多个真实 CLI 子进程验证 Cookie 持久化、actor/target 隔离、管理员 Bearer、HTTP 错误、超时、请求体、重定向、脱敏与本地状态恢复。它验证 CLI 本身，不代表外部 Google 或所有业务 API 已验收。

## 真实供应商的 Agent 组合验收

现有 scripts/auth-provider-real-e2e.mjs 已改用 CLI 的具名 actor 调平台配置、检查、试登录、发布和会话接口。供应商认证由实际 HTTP/浏览器完成；脚本不自行加载值文件，运行时经 mx-env 注入：

```sh
mx-env run --no-global -f .env.auth-e2e.local -f .env.auth-provisioning.local -- node scripts/auth-provider-real-e2e.mjs
```

AUTH_E2E_PROVIDERS 可选择 auth0,supabase；测试 RP 默认复用 Secret，显式 AUTH_E2E_ROTATE_AUTH0_SECRET=true 才主动轮换。当前 dev 已通过两者的实际配置→认证→会话→暂停/撤销；Supabase 使用临时用户且清理，token exchange 不作为前台社交按钮。真实 Google 回调另据用户授权，详见 [实际记录](../../docs/history/auth/records/AUTH_EXTERNAL_PROVIDER_ACCEPTANCE_2026-10-01.md)。

## 本机管理员恢复

部署者可以在能访问Core SQLite文件的服务器上执行：

```sh
mx-env run --no-global -- node packages/optimus-cli/bin/optimus.mjs admin reset-password <account>
```

命令优先使用`SQLITE_DATABASE_PATH`，建议设置为绝对路径；否则按当前工作目录下的`DATA_DIR`/`SQLITE_FILENAME`定位，不创建不存在的库。不支持通过该命令恢复远程MySQL/PostgreSQL账号。

成功返回`temporaryPassword`、`expiresAt`及`requiresPasswordChange:true`，普通终端输出只显示本次生成的随机临时口令。命令保存新盐/哈希、设置 60 分钟期限和强制改密标记，并递增凭据版本，使旧管理员身份失效；拒绝已停用的账号。

拿到口令后在后台登录，系统仅允许进入`/recover`，在最长 15 分钟的受限会话内设置不同的新密码。改密前允许重新登录恢复；首次成功改密消费恢复资格，并撤销旧恢复身份。避免将命令输出保存到公开日志。账号恢复列由 Core 启动迁移建立，应先完成当前版本迁移，命令不会自行创建或兼容旧数据库结构。
