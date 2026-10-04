# Auth0 / Supabase / Google 实际验收（2026-10-01）

## 范围

使用当前 dev Gateway 与已有测试租户，凭据通过 mx-env 注入。平台调用复用 Optimus CLI，不新增场景引擎或 CI 流程。Auth0 只准备 morphix-e2e 范围的 RP、数据库连接与测试用户；Supabase 创建并最终删除标注 morphix-e2e 的临时用户。

## 已通过

| 路径 | 实际验证 | 结果 |
|---|---|---|
| Auth0 数据库托管 OIDC | 当前来源 API 创建/编辑、按准确 Application 发现、精确路径导入、未验证禁止发布、真实托管页试登录/回调、CLI Session/refresh/logout、暂停和安全撤销、再次验证和稳定 userId | 已通过，平台 userId=3；测试 Realm auth-e2e |
| Supabase 密码→JWT 身份交换 | 实际 GoTrue 测试用户认证、平台固定 JWKS 验证 RS256/ES256、管理员试登录无平台 Cookie、正式交换、refresh/logout、暂停/撤销、用户归属稳定、测试路径不公开为前台按钮 | 已通过，最新验收 userId=7（修复后的首次复验为 5）；上游临时用户已删除，平台测试路径已归档 |
| Auth0 Google | 用户完成实际 Google 授权；固定 OIDC nonce/PKCE/签名回调、管理员试登录证据、发布到 default-client、真实 C端 /profile、Session 读取和刷新、重复登录、退出后重新登录、暂停保 Session/refresh 而禁止 begin、安全撤销后未认证、重开补试登录后仍归同一 userId | 已通过，平台 userId=6 |

Google 是当前 Auth0 测试租户的开发密钥链路。只读预检确认授权端点转到 accounts.google.com，用户在实际浏览器完成授权；没有伪造 Google 回调或把数据库登录当 Google。未配置自有 Google Client ID/Secret，因此该证据不代表自有 Google Cloud OAuth 项目的生产配置验收。Auth0 官方的开发密钥说明见 https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/devkeys 。

同一 userId 的重复登录与刷新已在用户当前 Portal 页通过 Harness FE 读取 /api/auth/session 核实；仅记录 authenticated、userId、Realm，不保存用户邮箱、姓名、Google subject、Cookie、授权码或 token。

## 真实验收发现的缺陷

### Auth0 issuer 尾斜杠不一致

实际 Google 回调返回 Provider returned an untrusted email proof。GenericOidcProvider 的身份 issuer 已 normalize，Auth0 verifiedEmail.upstreamIssuer 仍用原始带尾斜杠值。加入带/不带尾斜杠的真实签名 Driver 测试：修复前带尾斜杠用例失败，修复后通过。邮箱证明输出使用同一归一化规则，JWT 的签名、发行者、受众、nonce 和可信来源准入保持原有约束。用户重新授权后真实回调成功。

### 归档覆盖撤销版本

重复 Supabase 验收发现恢复后旧试登录证据可能仍有效。archiveConnection 在 setConnectionStatus 增加 sessionVersion 后又保存提前读取的整条 entity，将新版本覆盖。真实 SQLite 回归修复前 Expected 2 / Received 1，修复后保留新版本，恢复后旧证据失效，要求重新试登录。归档仅 update 归档字段并重新读取，不添加旧数据回填。实际 Supabase 恢复/配置/试登录/会话/再次归档复验通过。

## 可复用脚本

```sh
mx-env run --no-global -f .env.auth-e2e.local -f .env.auth-provisioning.local -- node scripts/auth-provider-real-e2e.mjs
```

脚本依赖进程注入值，不再自己加载 .env。AUTH_E2E_PROVIDERS 选择 auth0,supabase；AUTH_E2E_REPORT_FILE 可写仅含安全摘要的结果。平台请求由 CLI 负责具名会话和脱敏；真实供应商 HTTP/浏览器登录仍各自遵循其协议。

Auth0 现有专用 RP 的 Secret 默认复用；只有没有可读 RP Secret 或明确指定 AUTH_E2E_ROTATE_AUTH0_SECRET=true 才轮换，避免每次验收使该实例已验证的 Google 也失去 Runtime 证据。来源编辑时省略已保存且未轮换的运行凭据。Supabase 的归档测试路径可恢复并再次验收，清理失败不会被记作成功。

数据：默认 C端继续保留原生、Better Auth 和 Google · Auth0。Auth0 数据库验收在独立发布 Realm 中，共用当前 dev 数据库；Supabase 测试路径归档。日志/结果在 .dev/auth-acceptance（被 Git 忽略），不保存明文凭据。

## 检查与界限

API 29 suites / 162 tests、正式构建、git diff --check 通过。首次与重复外部试跑均记录；中间失败有明确回归重现和修复后的实际复验，没有用单元测试替代外部授权。

仍待验收：直连自有 Google OAuth、Supabase Google、Better Auth Google、同一个 Google 经多个供应商的真实回调、跨供应商联系方式补证。Supabase 公共设置实际返回 Google/Azure 关闭；不能把密码身份交换的成功提升为这些社交能力已交付。

最后复验：真实 Google logout 返回 200，随后 Session 未认证；沿已有供应商 SSO 再次登录后仍为 userId=6。再次执行 Auth0/Supabase 全流程后，Google 来源的验证状态仍为 passed，确认脚本默认不再轮换共享 RP Secret。
