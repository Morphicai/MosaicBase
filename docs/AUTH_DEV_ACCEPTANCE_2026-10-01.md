# Auth 真实 dev 验收闭环（2026-10-01）

## 环境与方法

代码基线 d373adc；使用用户授权重新初始化的当前 dev SQLite，未另建业务隔离环境，未接 CI。通过 Optimus CLI 通用 API 与具名 actor 组合流程；实际 Chrome 页执行供应商认证与 C端登录。进程凭据经 mx-env 注入；用户明确允许自动生成本地测试密钥，Better Auth 两个独立 32 字节随机密钥写入被 Git 忽略的 .env.local，权限 0600，未输出明文。

服务：管理后台 8082，Gateway 8084，C端 Next 8086，Better Auth 独立进程 8106。正常 /setup/initialize 成功，新管理员通过实际 /login 建立 CLI 和浏览器登录。

## 实际结果

| 流程 | 结果与范围 |
|---|---|
| 原生配置→发布→注册→登录 | 19 项实际 CLI 检查通过；使用 username-password，用户 auth_pilot，平台 userId=2 |
| 原生暂停/撤销 | 暂停项目发布后已有 Session 与 refresh 有效，新 begin 拒绝；撤销后原 Session 未认证；重新发布可登录并退出 |
| Better Auth 来源配置→目录→导入 | 当前 sources API 保存运行凭据；自动生成来源/path key；目录只描述 federated 托管方式，未冒充 Google |
| 未验证发布 | 后端拒绝；创建未发布 Binding 后才能试登录 |
| 管理员试登录 | 实际 Better Auth 托管页完成注册/登录和标准 OIDC 回调；试登录不签发平台业务 Cookie |
| Better Auth 登录与账号 | 35 项实际 CLI/浏览器检查通过；多次登录同平台 userId=1；上游证明核验后才由平台发 HttpOnly Cookie |
| Better Auth refresh/暂停/撤销 | 平台 refresh 成功；暂停实例保 Session/refresh 且阻断 begin；实例安全撤销后原 Session 失效；重新开启并补试登录证据后仍为同 userId |
| 真实管理后台 | 用实际管理员登录；编辑 Better Auth 保存的 Secret 不回显，留空保存保留凭据；检查记录/项目预览显示原生和 Better Auth；脚本错误 0 |
| 真实 C端 | native 与 Better Auth 各完成 /auth→登录→Portal callback/首页→读取 Session→logout，用户分别 2/1；页面脚本错误 0 |
| Auth0 管理发现 | 真实 CLI 管理凭据发现 Google 和两条数据库方式；未指定登录 Application，分配状态为 unknown。验收实例保持暂停，plan 已取消，没有发布 Auth0 登录 |
| Linux 安装与运行 | Node 22.22.1-bookworm-slim / pnpm 9.15.4，从选择的源码和 manifest 构建，frozen-lockfile 安装、ESM build、原生 SQLite、重复统一迁移及实际服务 discovery 全通过 |

上面是实际 dev HTTP 与浏览器结果，区别于先前的受控 HTTP fixture。测试账号和配置留在 dev 供人工体验。Better Auth 保持一条业务可用的托管路径；不宣称 supplier 的 emailVerified 就获得平台正式邮箱别名。平台业务模型仍由 RCAM/ClientUser/Session 拥有。

## 数据影响

- 一个正常新管理员（来自本地验收配置），一个原生用户、一个平台 Better Auth 用户；供应商私表一个认证用户。
- 默认 Realm 发布 username-password 与 Better Auth 托管入口，回跳设置为 http://localhost:8086/auth/callback。
- Better Auth Integration 为 better-auth-1a16c5da；Connection 为 better-auth-1a16c5da-federated-d3d7b834。
- Auth0 管理验收 Integration 为 auth0-management-dev，保持暂停；未创建其业务路径。
- 会话/事务/审计保留实际尝试记录。logout 只撤销当前会话；多次测试的其它会话按期限/来源版本验证，不能仅以表里 active 行数宣称所有旧 token 均有效。
- Linux 临时数据库位于容器内，进程结束后清理；此前 MySQL 验收临时库也已删除。

## 发现与处理

原生注册的首次试跑使用 auth-pilot，当前用户名策略仅接受字母/数字/下划线，因此服务拒绝。按现有策略改用 auth_pilot 后注册/登录通过，无需修改用户名规则。

管理页面显示开发/测试模式验证码非必填，但空值提交不满足 API DTO 的四字符字段。已在后台 useAuth 的提交中仅为非生产环境补默认占位；实际空验证码浏览器登录通过，生产仍要求用户填写验证码。

## 验收记录与剩余外部门槛

本次临时组合脚本/脱敏结果位于 .dev/auth-acceptance（native.mjs、better-auth.mjs、admin-browser.mjs、portal-browser.mjs 及对应 result.json），不增加 CLI 领域场景命令、不固化 CI。Linux build context 在 .dev/better-auth-linux，构建日志 /tmp/optimus-better-auth-linux.log。

管理后台交互 3 tests 和构建通过；先前 API 160 tests、SDK/CLI 和 Better Auth 实际服务测试的范围按原记录保留，本轮没有把外部 OAuth 声称为已通过。

仍未完成的外部场景：真实直连 Google / Auth0 Google / Supabase Google / Better Auth Google 授权、同 Google 多路径、跨供应商可信邮箱真实补证。Supabase PAT/测试用户凭据未就绪；本地普通邮箱密码和托管入口的成功不能替代这些证明。它们继续由 AUTH_PROVIDER_ACCEPTANCE_PLAN.md 单独管理，首批本地试点与方法管理变更可独立闭环。
