> 历史交付记录：从当前指南分离。按各段记录日期解释，不作为当前配置步骤；当前入口见认证架构。

## 验收与实际影响

- 微服务测试：管理权限、缺项、版本冲突、停用、密文存储、重启恢复、标准 OIDC、可信 Session 方法声明、真实库 Google JWT/JWKS/PKCE 的受控上游 fixture。
- HTTP/SQLite：实际平台 Controller、Credential Store、Adapter、目录、导入、发布、RCAM 与 Cookie；错误方式拒绝，托管/精确方式复用 UUID，CLI 持久化刷新/退出。
- SDK：默认选择、显式路径和 kind 选择一致；不静默换到别的供应商。
- 后台：组件测试和实际 dev 页面确认方式选择、回调、只写密钥和保存入口。没有嵌入第三方后台。
- 当前 dev：CLI 配置→运行目录→导入/发布→精确邮箱 OIDC→Session→刷新/退出→相同账号托管登录；真实浏览器 Portal→供应商表单→回调→资料页→退出通过。
- 本轮没有删除已有用户、修改管理员密码或迁移其它供应商。自动验收创建了若干本地 testing.invalid 账号及其身份记录，报告明确 testAccountRetained=true；这些记录不是外部真实用户。

证据在忽略目录 `.dev/auth-acceptance/better-management-*.log`、`better-managed-dev-report.json` 与 `better-managed-portal.png`。真实第三方应用凭据还需由管理员在面板填写，不能把 Google fixture 结果称为真实云授权成功。

可复用命令：

```sh
pnpm --filter @optimus/auth-provider-contract test
pnpm --filter @optimus/auth-sdk test
pnpm --filter @optimus/auth-provider-better-auth-service test
pnpm --filter optimus-ui run test --runTestsByPath src/pages/auth-console/providers/BetterAuthConnect.test.jsx
node scripts/better-auth-management-e2e.mjs
```

微服务的跨平台 Broker 测试加载 API 当前构建产物，先执行 `pnpm --filter nest-service exec tsc -p tsconfig.build.json`。真实 dev 脚本需要 `.dev/auth-acceptance/better-managed-cli-state` 中经实际 Gateway 核验的管理员 actor；使用自己的现有登录会话或 CLI 正常管理员登录，不重置密码、不伪造权限。脚本创建本地测试账号，保留记录，关闭它自己的会话。


## 联调中修复的共享问题

| 现象 | 初始假设及依据 | 实际原因与修复 | 证据 |
| --- | --- | --- | --- |
| 默认供应商已保存，但 SDK 无参 begin 选择别的入口 | Realm 默认 Binding 已生效，因此预期 SDK 自动遵循 | SDK 自行按排序选第一项；公开 defaultConnectionKey 纳入 version，SDK 在候选集内遵循默认，精确路径仍优先 | SDK 默认/精确/kind 测试和真实 dev begin |
| 邮箱已关闭仍出现在公开清单 | 设置缓存失效后会读取完整新目录，因此先清空旧 snapshot | 清空会丢失缺项关闭判定的旧事实；保留目录、失效有效期并切换私有 inspectionGeneration，过期检查不能覆盖新事实 | 关闭后公开清单移除、旧 SDK 缓存请求拒绝 |
| Google 回调成功但没有返回 Broker | 邮箱 OIDC 已成功，预期同样的额外参数即可衔接社交回调 | 真实库 fixture 观察到回到供应商页面；采用受签名参数和新近 Session 约束的官方 consent 继续接口，未改写认证协议 | 真实 Google Driver/JWT/JWKS/PKCE fixture 的 OIDC 兑换成功 |

没有向外部仓库提交 issue 或工具反馈。浏览器验收按 API 返回的唯一 Connection test ID 选择，避免按钮的图标可访问名称影响文本匹配。



### 本次验收证据与限制

- 18 种社交方式：真实 Better Auth 实现生成授权地址，校验各自回调、state 和特殊参数；Google 的完整回调继续由真实库 + 受控上游 fixture 验证。
- 邮箱 OTP、Magic Link、手机 OTP、用户名注册、邮箱验证、密码重置：真实 HTTP/SQLite/Better Auth 执行，验证已签名方法、错误凭据及重放拒绝。邮件和短信使用受控投递 fixture，没有宣称真实收件或短信送达。
- 管理 → 动态目录 → 导入/发布 → SDK 精确邮箱 OTP → 平台 Cookie：完整服务集成测试通过，与先前密码登录复用同一平台 userId。
- Chrome + 虚拟 WebAuthn 认证器：方式切换、邮箱 OTP 登录、Passkey 登记/登录/删除及已签名 passkey 方法通过。截图：忽略目录 `.dev/auth-acceptance/better-common-passkey.png`。
- 原后台配置改为通用 configure 操作；组件验证秘密不回填、Apple 多行私钥、SMTP 数字字段及切换时丢弃未保存私钥。
- 当前 dev 保留已保存的来源、账号、密码与登录配置。新方式没有填入假凭据或自动发布。当前服务 origin 为 127.0.0.1，因此不能开启 Passkey；部署成 HTTPS 域名或重新配对 localhost 后才可使用。不能仅在浏览器地址栏改 hostname。
- SQLite 已验证增量迁移重跑；MySQL 共用迁移但本轮未连接真实 MySQL 验收。官方云授权、真实邮件/SMS 投递仍需部署者配置后验收。


### 本轮运行结果

- 契约 32 项、供应商 11 项、API 相关 64 项、后台组件 3 项通过；API TypeScript 构建、供应商浏览器资源构建和 OpenSpec strict 校验通过。
- 当前 dev 统一 TypeORM 迁移成功；管理接口确认 24 种方式、2 个发送通道。仅邮箱密码已开启；邮件和短信尚未配置，其它新方式未自动启用。
- `node scripts/better-auth-common-dev-e2e.mjs` 两次完成真实供应商页面注册/退出、Portal 精确邮箱路径登录、平台 UUID 会话、Profile 与退出；第二次用于确认登录错误参数处理修改后的 OIDC 回跳。
- 本轮在当前 dev 新增并保留两个 `common-…@testing.invalid` 本地验收账号；保留原账号、密码、来源配置及发布关系。测试没有修改供应商设置。
- 报告和截图：`.dev/auth-acceptance/better-common-dev-report.json`、`better-common-dev-portal.png`。测试 fixture 数据库已清理；dev 验收账号按现有策略保留。

可复用的新验收命令（从仓库根目录）：

```sh
pnpm --filter @optimus/auth-provider-better-auth-service build
pnpm --filter nest-service exec tsc -p tsconfig.build.json
pnpm --filter @optimus/auth-provider-better-auth-service test
node scripts/better-auth-common-dev-e2e.mjs
```

最后一条命令使用已发布的 dev 邮箱路径，不要求管理员凭据；每次创建一个新的本地验收账号并保留记录。它不配置外部应用或验证云端社交授权。更完整的配置/发布/邮件 OTP 闭环位于供应商 `management-broker.test.mjs`。


## 交付 Review 与后续事项（2026-10-04）

代码交付提交为 `1faaa90`，分支为 `main`。后台配置、方法发现、导入/发布、SDK/UI 登录、平台身份归属与 Session、刷新/退出已具备闭环证据。24 种方式表示配置和运行接入范围；18 种社交方式尚未全部取得真实外部授权回调证据。整个 Auth 的跨供应商账号归属与安全生命周期仍需完成以下工作。

| 优先级 | 待完成事项 | 当前证据 | 完成条件 |
| --- | --- | --- | --- |
| P1 | 供应商密码重置与平台 Session 的安全策略及联动 | Better Auth 配置 `revokeSessionsOnPasswordReset`；平台 Session 独立检查本地状态、来源版本和租约，当前没有密码重置事件联动。此结论来自代码检查，未重置真实 dev 用户密码 | 明确受影响的会话范围，实现受信安全事件或平台统一操作，并验证重置后平台会话按策略失效 |
| P1 | 扩展可信联系方式证明及跨供应商账号归属 | 当前可信邮箱准入主要覆盖 Google，可信手机号准入覆盖 Supabase OTP；Better Auth OTP 的证明尚未进入平台联系方式归属链路，普通 profile 不作为唯一性证明 | 在保持来源、subject、验证方式及时间约束的前提下接入证明；验证相同已验证联系方式的归属、冲突、未验证及换号场景 |
| P2 | 无密码账号设置用户名后的密码建立流程 | 临时库复现邮箱 OTP 登录 200、保存用户名 200、密码凭据数 0、用户名密码登录 401、找回密码默认关闭 | 根据账号能力提供密码建立/恢复引导或限制当前用户名入口，验证 OTP/社交用户到用户名密码登录的完整流程 |

本次 Review 复跑供应商 11 项、SDK 24 项、Auth API 集成 20 项，共 55 项通过。另有上述用户名流程的行为复现。临时测试库已清理；未修改当前 dev 来源配置、用户或管理员密码。四个 dev 服务 HTTP 检查均为 200。

真实云社交授权、真实邮件/SMS 投递及真实 MySQL 验收继续独立记录；本地 fixture 或授权地址生成成功不替代这些结果。上述三个后续事项未声明修复完成。



### 数据与验收

统一 TypeORM 增量迁移增加供应商用户安全 epoch 与服务端 Session 证明/版本字段。平台使用现有 Session metadata 和身份内部快照，不增加旧名称转换、旧端点别名或数据回填分支。

- Contract：32 项通过。
- Supplier：13 项通过，包含完整配置/发布/SDK/平台会话、两个独立 issuer 的邮箱归属、密码重置后访问/刷新拒绝，以及浏览器密码建立流程。
- API：身份目录/会话/HTTP/目录 42 项，表单/来源/探测 36 项通过。
- Admin：21 项通过；API 编译、供应商浏览器构建、frozen 安装与 OpenSpec strict 校验通过。

所有供应商 HTTP fixture、SMTP/SMS 传输 fixture 及临时测试库均明确区别于真实云账号验收。当前 dev 的来源、用户和管理员密码保留；安全状态要求变化后旧登录可能需要重新认证。


### 已固化的边界

| 观察 | 原因 | 落点 |
| --- | --- | --- |
| Passkey 生成登记参数成功，浏览器仍拒绝 | WebAuthn RP ID 不接受 IP 地址 | 统一 origin 检查、后台提示、localhost 浏览器测试 |
| 短时间内批量社交测试返回 429 | 官方库对登录接口有更严格的内置限流 | 仅进程内测试关闭限流；真实服务保留限流，Node 用 socket 对端地址覆写专用 IP header |
| 邮件 sender 抛错但 OTP 接口返回 200 | 官方 runInBackgroundOrAwait 记录发送错误，接口仍统一受理 | 区分受理、投递与认证，修正文案并验证无会话 |
| 旧回归仍期待创建 Google 直连来源 | 测试落后于已确认的移除决策 | 更新测试验证原生来源与拒绝 Google 直连，未恢复兼容入口 |

生产反向代理需规划可信客户端地址转发；当前内置 HTTP server 按 socket peer 限流，代理后的多个用户可能共用限流桶。单实例边界不变。
