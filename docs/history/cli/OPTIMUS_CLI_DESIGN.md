# Optimus CLI 设计方案

> 历史资料：首版已实现并验收（见[CLI初版验收](ACCEPTANCE_2026-09-29.md)），本文保留设计理由；当前命令与限制以 [`packages/optimus-cli/README.md`](../../../packages/optimus-cli/README.md) 为准，命名迁移按[技术命名边界](../../NAMING.md)另行立项。

> 状态：首版已实现；实际命令与限制见 [`packages/optimus-cli/README.md`](../../../packages/optimus-cli/README.md)。2026-09-29。

## 目的与命名

名称使用 **Optimus CLI**。它面向开发 Agent 和开发者，提供稳定、可组合的命令来调用当前 dev 环境的 Optimus API。`probe` 容易与现有的服务健康探测混淆，也容易让调用工具被误解为固定验收框架。未来如需专门的诊断能力，可作为 `optimus probe` 子命令增加。

Agent 决定调用哪些接口、如何比较前后结果以及是否继续探索。CLI 只负责可重复的 HTTP 调用、身份上下文、响应整理和调用证据。现有 Jest、浏览器 E2E 与 CI 保持独立；Optimus CLI 不承担 CI 门禁，也不维护固定场景清单。

## 范围

第一版只连接现有 dev Gateway，不启动服务、不创建隔离环境、不直接连接数据库、不导入 Nest Controller 或 Entity。所有平台、管理端、C 端和业务服务请求都走已配置的 Gateway origin 与相对路径；模块不能自行改用业务服务 host/port。

通用 `api` 命令可以调用任何当前 API。领域命令只封装多次出现且确有价值的调用顺序，例如 Auth 的登录、会话查询与退出；领域规则及最终验收结论仍由服务端和调用它的 Agent 负责。

## 单包结构

```text
packages/optimus-cli/
├── package.json                 # @mosaic-base/cli，bin: optimus
├── bin/optimus.mjs             # 唯一命令入口，Node ESM
└── src/
    ├── core/
    │   ├── target.mjs          # dev Gateway origin
    │   ├── request.mjs         # HTTP、超时、统一响应壳
    │   ├── actor-session.mjs   # 按 target + origin + actor 保存短期 Cookie/身份
    │   └── output.mjs          # JSON/文本输出与敏感字段脱敏
    └── commands/
        ├── api.mjs             # 通用 API 请求
        ├── auth.mjs            # 首个便捷模块
        └── browser-session.mjs # 本机浏览器平台 Cookie → CLI actor，必须经 API 验证
```

命令模块是同一个包内的普通文件，由入口显式注册。不建立动态插件系统；当 Order、Partner 或 Agent 的 API 调用形成稳定的重复模式时，增加相应的 `commands/*.mjs` 文件。各模块共用 `core/request.mjs` 和同一身份上下文，彼此不直接调用。

## 命令契约

以下命令已实现；在仓库根目录使用 `pnpm --silent optimus ...`：

```bash
# 通用路径：相对 dev Gateway origin，不接受任意外部 URL
optimus api call GET /api/auth/realms/default-client/public-config --as anonymous --json
optimus api call GET /api/auth/control/summary --as admin --json
optimus api call GET /api/auth/session --as user-a --expect-status 200 --json

# Auth 便捷命令
optimus auth methods --realm default-client --json
optimus auth begin --realm default-client --connection google-main --as user-a --json
optimus auth password --realm default-client --connection username-password \
  --identifier-kind username --identifier test-user --password-env OPTIMUS_TEST_PASSWORD --as user-a
optimus auth session --as user-a --json
optimus auth logout --as user-a --json
```

`api call` 支持 GET、POST、PUT、PATCH、DELETE；请求体通过文件或 stdin 提供，密码和 token 不接受命令行明文参数。`--as` 将同一 Agent 连续调用中的 Cookie 或注入的 Bearer 身份隔开。`auth` 命令以 `@mosaic-base/auth-sdk` 的现有行为为准，并给它注入 Node 请求传输；当前 SDK 的浏览器适配器不用于 CLI。

`--body-template` 支持 JSON 中的 `{"$env":"KEY"}` 引用，配置敏感字段由进程注入，模板保持无 Secret。
浏览器完成固定 OAuth callback 后，`session import-browser` 仅导入当前 Gateway 的平台 Cookie，
经 `/api/auth/session` 确认认证状态后提交到 actor；核实失败保留原状态。它只连接 loopback
CDP，并保留用户浏览器和页面。首版以普通 Chrome 持久化上下文为支持范围；已有无痕上下文不支持。

每条命令可输出机器可读 JSON：

```json
{
  "target": "dev",
  "actor": "user-a",
  "method": "GET",
  "path": "/api/auth/session",
  "transportOk": true,
  "httpStatus": 200,
  "businessCode": 200,
  "requestId": "...",
  "durationMs": 12,
  "data": { "authenticated": true, "user": { "userId": "..." } },
  "cookieChanges": []
}
```

HTTP 4xx/5xx 是 Agent 可能主动验证的业务事实，CLI 应完整返回状态和安全的响应摘要。命令参数错误或网络请求未完成才是 CLI 执行错误。传入 `--expect-status` 时，状态不匹配返回非零退出码，便于 Agent 做精确比较。CLI 不以 HTTP 200 自行推断业务正确。

## 身份、会话与配置

- 默认目标为本机 dev Gateway；输出始终标明 target 与 origin。目标地址只来自配置或环境变量，请求命令只接受 `/` 开头的相对路径。
- 匿名、C 端 Cookie、管理 Bearer 和服务身份分别命名，不能把某个 actor 的凭据自动带入另一 actor。首版可通过 `--bearer-env` 注入服务 token；签发仍由现有 `@mosaic-base/server-sdk` 或调用方负责，没有新增签发命令。
- Node 的原生 `fetch` 不保存响应 Cookie。CLI 为每个 target + actor 维护短期本地 Cookie 会话；文件仅当前用户可读，具有到期和显式清除命令。JSON 输出只包含 Cookie 名称与属性，不包含值。
- 启动所需密码、API key 和签名密钥通过 morphix-env 注入进程；CLI 参数只接收环境变量名称或凭据别名，不打印注入值。普通业务响应中的敏感字段也须脱敏。
- 当前 dev 环境是默认调用目标。写操作按真实 API 权限执行；CLI 不自动创建或清理业务资源。Agent 根据任务决定使用哪个测试账号或资源，并在结论中说明实际影响。

## 与现有能力的关系

- `@mosaic-base/auth-sdk` 提供 Auth 状态和登录流程；`commands/auth.mjs` 提供命令行调用方式与 Node Cookie 传输。
- `@mosaic-base/platform-client` 和 `@mosaic-base/server-sdk` 已封装部分平台/服务身份调用；后续模块有匹配能力时直接复用，避免另写协议。
- `ServiceProbeService` 继续做健康与指标轮询，不与 CLI 共用名称或职责。
- Codex、Claude 等开发 Agent 可直接执行 CLI。仓库内的 `agent-service` 当前只调用登记的 HTTP 工具；若将来需要由它调用 CLI 能力，应提供受限工具适配器并复用本包请求核心，不开放任意 shell 执行。

## 首版完成条件

1. 一个 workspace 包和一个 `optimus` 命令，`api call` 可在 dev Gateway 上进行匿名及具名身份请求。
2. Auth 模块可查公开方法、发起指定 Connection、用环境注入的密码登录、查询会话和退出。
3. 跨命令 Cookie 会话正确复用与清除；不同 actor 不串会话；输出不含 token、Cookie 值或密码。
4. HTTP 错误和网络错误被区分；`--json` 字段稳定，`--expect-status` 可验证预期拒绝。
5. 本地测试覆盖命令解析、会话隔离、脱敏和真实 HTTP 交互；不新增 CI 工作流或固定业务场景引擎。
