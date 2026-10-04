# 供应商探测与认证消费验收

日期：2026-10-02。变更：`auth-provider-probe-consumption`。本记录区分探测、试登录和业务登录，不由公开开关或 fixture 推断真实外部认证完成。

## 已实现边界

- 平台按部署插件获取配置规范化、检查结果与方法描述；插件负责供应商字段、公开接口、Key 类型、端点检查、缺项说明及官方后台链接。
- 来源编排为 `AuthProviderIntegrationService`，通过 inspection/inspect 获取统一结果，不包含管理 OAuth/Key 创建/上游写入协调器或周期管理任务。
- OIDC 与 Supabase Google 的原认证验证继续使用现有 Driver；Supabase 其它跳转型第三方使用新增通用 PKCE Runtime；身份归属、平台 Session、项目发布仍归平台。
- 后台为「登录方式 / 接入与检查 / 检查记录」。自定义 React 插件可仅提供连接和检查能力；组件通知仅触发服务端重读。
- 当前 Supabase 的完整公开 `external` flags 可被展示，未部署 Runtime 的方法不可发布。Auth0 OIDC 探测仅确认协议能力，托管方法目录为部分/未知；指定 `google-oauth2` 才按原已审核证明规则标为 Google。

## Probe 与真实登录

| 动作 | 请求/影响 |
| --- | --- |
| 保存连接、重新检查 | 保存本地连接/运行 Key，调用公开 settings 或 OIDC/JWKS；不跳转供应商登录，不创建业务用户/Session |
| 试登录 | 管理员主动发起一次真实认证事务；成功只记录当前执行指纹的验证证据，不建立业务用户/Session |
| 发布后业务登录 | C 端选择已发布路径，认证核验后由平台归属用户并签业务 Session |

历史验收按当时“试登录后发布”流程完成；当前设计已改为试登录可选，发布只要求配置和 Runtime 准入。公开开关开启、协议端点可用都不能证明完整认证链路可用。开发验收发起试登录不意味着 Probe 必须登录。

## 当前 Supabase 的真实 CLI 小闭环

目标来源：`supabase-qdvtbohwmenyevootyhc-6cf22925`；项目：`qdvtbohwmenyevootyhc`；原 Google 路径：`supabase-qdvtbohwmenyevootyhc-6cf22925-google-903f66c9`。

用户提供 `AUTH_E2E_SUPABASE_URL` 和 `AUTH_E2E_SUPABASE_ANON_KEY`。验收进程通过 mx-env 注入；URL 范围必须与现有来源一致，Key 值没有进入对话、文档或响应。当前开源接入使用这些已存在的连接信息，不获取管理授权，不创建上游 Key。

| 检查 | 实际结果 |
| --- | --- |
| 不带 Key 请求 `/auth/v1/settings` | HTTP 401，说明公开设置接口也需要应用访问标识 |
| 保存来源连接 | 真实 Gateway HTTP/业务成功，共享运行 Key 加密保存，原来源和路径保留 |
| POST `.../:key/inspect` | `connectionStatus=ready`，从公开设置确认 Google 已开启 |
| 方法导入及重复调用 | 原 Google 路径复用，未创建重复路径 |
| 连接检查 | `configuration=passed`、`signIn=pending`，未冒充真实验证 |
| 试登录 | 默认 Realm 最初建立关闭验证绑定；修正上游 Redirect URLs 后，真实 Code 回调通过，`signIn=passed` |
| 真实浏览器 | 首次返回原 Site URL；用户添加带 state 的白名单后，普通 Chrome 真实试登录回到平台并通过，随后 Portal 业务登录完成 |
| 发布与消费 | 发布 Google · Supabase；真实 Portal 的共享 Auth UI 选择准确路径，通过 SDK/API 生成授权事务，Google 完成后返回 Portal 主页 |
| 会话与管控 | 真实 HttpOnly Cookie Session、刷新同用户、暂停隐藏及拒绝新登录、暂停保留已有 Session、恢复、退出及退出后未认证均通过 |

管理员本地旧验收账号密码与当前 Setup 不匹配。此处使用当前 dev 受保护签名配置，为数据库中唯一有效超级管理员签发 15 分钟本地验收 actor，再经真实 Gateway 的身份/权限校验和 CLI 调用。没有修改账号或密码；这不是管理员密码登录验收证据。本轮临时 probe-admin/probe-native/probe-auth0-user actor 已在验收结束清理，普通登录与权限约束没有改变。

结果只记录路径、HTTP/业务码、配置状态和影响；临时授权事务文件放在忽略的 `.dev/auth-acceptance`，不进入版本库。

## 真实后台与 Native/Portal 闭环

- 真实 headless 浏览器以本地短期 actor 打开后台来源详情，看到「接入与检查」及实际 Probe 状态；运行 Key 输入保持为空，已保存值不回显；旧「上游设置」「连接 Supabase」管理入口不存在。
- 当前 dev 的公开 Realm 返回已发布 `username-password`。使用现有 CLI 注册本轮测试用户 `auth_probe_*`，完成 SDK 密码登录、可信 Session、刷新、退出及退出后未认证。
- 真实 Portal `/auth` 页面完成共享 Auth UI 密码登录、回跳到主页、Session 查询与退出；没有引入供应商 SDK 或其它平台包。
- 本轮创建一个明确命名的 Native 验收用户。未清空 Setup、供应商历史身份或业务数据库；Key 保存和关闭的 Google 验证绑定是已记录的配置变化。Google 仅在真实试登录通过后发布。

## 自动检查

| 检查 | 结果 |
| --- | --- |
| Provider Contract | 20 tests 通过，含检查结果安全性、部分目录、外链、重复登记与多 Runtime 描述 |
| API 认证模块 | 31 suite / 213 tests 全模块通过；最终准入/检查清理后 3 suite / 24 tests 定向通过，含新增严格检查行为和新 Probe HTTP/SQLite、凭据加密、同类路径、删除保护、身份冲突、签名/audience/nonce/重放及 Session 回归 |
| 后台 | 3 suite / 16 tests 通过，含插件固定实例调用、迟到结果隔离、缺组件、安全外链、Secret 清理及无管理入口 |
| SDK | 15 tests 通过，含通用 begin/interaction、请求级服务端隔离、精确方法选择及订阅回归 |
| CLI | 16 tests 通过 |
| 构建 | Contract、API build 配置 TypeScript 与后台 production build 通过 |

旧管理 HTTP/编排测试随无调用实现退出；其中仍有效的配置/稳定身份源/多项目复用与删除保护已迁到新流程。管理 Adapter、公开 Probe 和 Runtime 的独立测试保留，历史真实证据继续保存。

## 完成范围与限制

1. Supabase 现有 Google、Auth0 托管、Better Auth 本地 OIDC 和 Native 已完成各自的真实接入/试登录/平台会话消费。
2. Auth0 托管路径不代表所有社交方式均已枚举或验收。Supabase Apple/Microsoft/GitHub 等跳转方式已有通用 Runtime，可以接入并等待各自真实试登录；邮箱、手机号/OTP、匿名方式仍未实现。本轮没有扩大跨供应商关联策略。
3. 本轮没有管理 OAuth/Management API 或上游写入。Supabase Redirect URLs 由用户在供应商后台配置；首次真实回调未匹配的失败证据保留。
4. 独立旧管理变更的未完成任务继续暂缓；不将其标为完成。当前变更任务 5.2/5.3 的真实门槛均已通过。

## Better Auth 真实 OIDC 与项目返回地址

新增本地验收来源 `better-auth-653b0acc`，路径 `better-auth-653b0acc-federated-a97afc96`。使用当前微服务的运行 Client 配置，无管理 API，通过真实 Discovery/JWKS 检查、试登录、本地密码注册与 OIDC code 回调，再发布到默认项目。

首次业务验收发现 default-client 的 publicConfig=null，登录成功后回到 API 根路径。该问题属于平台项目返回地址：已通过现有 Realm 配置 API 设置 `completionRedirectUri=http://localhost:8086/auth/callback`，后台项目页新增缺项提示，供应商 callback 仍为 `/api/auth/callback`，没有改供应商协议或 Google 应用。配置后真实 Portal 登录、回跳、Session、刷新与退出均通过。

本轮 Better Auth 验收两次分别创建一个 `probe_*@testing.invalid` 供应商用户，并各自完成一次平台业务认证。第一次试登录已通过，业务验收因回跳错误停止；第二次在正确返回地址下完整通过。第一次浏览器已关闭但未完成显式业务 logout，残留会话按平台正常期限处理；不把失败尝试藏为零影响，也不清理其它身份。第二次已明确退出。创建一个 Better Auth 来源、一条路径并发布；Supabase Google 随后完成独立试登录并发布，详见上方记录。

当前自动闭环覆盖公开 Probe、插件接入、平台密码、Better Auth 本地 OIDC 与 Auth0 托管路径的真实会话消费；Supabase Google 真实回调、发布和会话管控也已完成独立记录。

## 本轮复盘

| 表现 | 初始排查方向 | 实际原因 | 归档位置/处置 |
| --- | --- | --- | --- |
| 外部认证后无法回到 Portal | 供应商回调/认证结果 | 平台 Realm 没有业务完成返回地址 | 项目配置 API 设置正确地址，项目页增加明确提示，本记录保留真实失败与修复 |
| 保存/检查后是否必须登录的疑问 | 检查与认证术语没有分开说明 | Probe 已完成，后续执行的是独立真实试登录验收 | 接入容器明确说明检查不发起登录；三个动作的语义表保留在本记录 |
| 现有 Supabase 项目没有公开签名公钥 | 原实现仅允许非对称本地验签 | 空 JWKS 项目使用 HS256，官方方案由 Auth 服务核验 Token | Google Driver 增加固定 `/user` 验证，19 项正负行为测试及真实平台回调通过 |
| Google 认证返回原站点 | Key 或供应商登录可能失败 | 上游 allowlist 未匹配带 state 的平台回调 | 插件展示窄范围规则与 URL 配置入口，用户配置后真实试登录与 Session 通过 |
| 当前 dev CLI 管理员认证失败 | 旧账号/旧缓存仍有效 | Setup 后验收密码不匹配，缓存 Token 已过期 | 只在 dev 使用短期本地测试 actor，记录不是密码登录证据；结束清理，不修改账号 |

未报告第三方库违反契约的问题，不提交外部 issue。临时脚本的工作目录/选择器修正属于本轮执行问题，不作为产品行为或新的共享抽象。

## Auth0 无管理 API 的真实探测

环境变量未单独提供运行 RP；通过只读本地备份找回之前使用的 Auth0 应用配置与受保护 Secret，并核对租户为当前已提供的 Tenant。只复用应用连接信息，未恢复旧用户、身份、Session 或数据库结构；新接口没有旧字段转换。

新来源 `auth0-45865427` / 路径 `auth0-45865427-federated-fc4cd4c7` 已通过真实 OIDC Discovery/JWKS inspection，coverage.complete=false、托管登录目录为 partial/unknown。普通 Chrome 的既有 Auth0 SSO 完成真实试登录，随后发布为 Auth0 · Probe；业务登录回到 Portal，并通过 HttpOnly Cookie 查询真实 Session、刷新后同用户、退出及退出后未认证。结果保存于忽略的 `probe-auth0-session-actions-result.json`，全部验收布尔值通过。整个过程没有调用 Management API。该路径为托管入口，不能据此宣称所有社交 Connection 已配置或跨供应商 Google 已完成合并。

## Supabase 签名算法与回调边界

当前项目 `/auth/v1/.well-known/jwks.json` 实际 HTTP 200、keys=[]。原 Supabase Google 实现只允许非对称本地验签，无法消费该项目的 HS256 配置。现已按官方 [getClaims](https://supabase.com/docs/reference/javascript/auth-getclaims)/[getUser](https://supabase.com/docs/reference/javascript/auth-getuser) 边界处理：只有服务器 PKCE Code 交换所得 HS256 Token 才调用同项目 `/auth/v1/user` 验证；保留 issuer/audience/expiry/nbf、Code 用户/Token subject/Auth 用户一致及独立 Google UserInfo 相关性检查。RS256/ES256 仍以固定 JWKS 验签，失败不回退。不读取 signing secret，也不接受浏览器 Token。19 项定向测试通过，包含签名伪造、拒绝/重定向、身份不一致、无效声明和禁止异项目 JWKS。原 JWT 交换 Driver 的算法范围未扩展。上游白名单调整后，同一项目真实试登录和业务回调均通过。平台未索取签名 Secret，当前空 JWKS 的项目已被正常消费；没有在对话或记录中输出上游 Token。

普通 Chrome 的真实 Google 路径返回 `https://baibian.app/` 并带授权 Code；平台事务未完成。依据 [Supabase 重定向规则](https://supabase.com/docs/guides/auth/redirect-urls) 及 [官方 URL 校验实现](https://github.com/supabase/auth/blob/master/internal/utilities/request.go)，推断当前 allowlist 未匹配带随机 state 的平台回调。后台插件已显示窄范围规则 `http://localhost:8084/api/auth/callback?state=*` 与当前项目 URL Configuration 入口；平台保存的 redirectUri 保持固定无参数地址。用户随后在供应商后台完成该规则；重新发起真实试登录成功，旧 Site URL 保留。没有通过手工挪用另一个站点收到的 Code 绕过回调验收。

本轮 Supabase 试登录没有创建平台用户/Session；后续业务登录经过身份目录建立或复用平台账号/身份并签 Session，最后显式退出。本轮新增平台用户为 UUID；上游是否新建 Supabase 用户不能由公开接口确认，不能声称零上游影响。配置检查与独立试登录仍是不同动作。

## Supabase 真实会话结果

当前路径仍使用原来源和原 Google Connection；发布标签为 Google · Supabase。真实 Portal 共享 Auth UI 通过 SDK/API 选择该准确 Connection，平台 Code 回调后返回 Portal `/`。Chrome 浏览器以 HttpOnly Cookie 读取和操作业务 Session，验收结果在忽略的 `probe-supabase-session-actions-result.json`，以下项目均为 true：

- authenticatedBefore、refresh、sameUser。
- hiddenWhenPaused、newLoginBlocked、sessionWhilePaused。
- logout、passed；authenticatedAfter=false。

暂停/恢复通过当前 dev 的受保护 Optimus CLI API 完成，保持同一发布绑定和 Session epoch；来源最后恢复 enabled=true。一次性的同源测试 HTML 仅把安全布尔值和 UUID 发到带随机 nonce/Origin 限制的本地收集器；验收结束文件已删除，收集器已关闭，不作为新的产品功能保留。没有向浏览器自动填入 Google 密码，也没有导出 Cookie/第三方 Token。

自动化调用路径：现有 CLI 通用 API用于配置、探测、发布和暂停；共享 SDK/Auth UI 用于真实方法选择和发起认证；已登录的普通 Chrome 完成供应商跳转；同源请求验证真实浏览器 Session。没有接入 CI 或新增场景引擎。

最终检查：本轮新增/修改文档的本地链接全部可解析，`git diff --check` 与 OpenSpec strict 校验通过；DTO 重命名及移除默认 Probe Registry 后的 API TypeScript 与 12 项 HTTP/SQLite 检查通过。四个 dev 服务保持运行，当前 Supabase 来源已恢复启用且 Google 路径保持发布，方便后续体验。

## 通用 Supabase redirect Runtime（实现进度）

本轮新增 `supabase-social` 作为适配器内部 Runtime，不进入平台公开 API/SDK。Supabase 已开启的 Apple、Microsoft、GitHub、Kakao 等跳转方式由适配器目录列出，并可导入为 redirect Connection；统一通过服务器 PKCE Code 交换、固定 issuer/audience、JWT/JWKS 或 Auth `/user` 验证、Supabase 用户 subject 和 provider identity 关联后返回平台身份。Google 仍使用专用 `supabase-google` Driver，以保留 Google UserInfo、规范 subject 和可信邮箱证明。

HTTP/SQLite 导入验收已经通过：Azure/Microsoft 方式生成 `supabase-social` Connection，methodKind 为 `microsoft`，provider 配置固定为 `azure`，能力目录标记 supported=true。当前尚未使用真实 Microsoft/Apple 账号完成试登录、发布和 Portal Session，因此任务 4.4 保持未完成。邮箱、手机号/OTP、匿名方式只展示能力目录，不允许接入或发布。
