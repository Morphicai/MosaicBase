# 租户 SSO 域名路由

企业客户(租户)可让自己的员工用公司身份源登录平台托管的站点:企业 A 连它的 Entra ID、企业 B 连它的 Keycloak。协议层复用同一份 `generic-oidc` Driver(Entra ID / Okta / Google Workspace / Keycloak / Authentik / Zitadel 均走标准 OIDC,无需逐厂商适配);本能力补齐 B 端体验与管控:按邮箱域名路由(identifier-first)与租户级强制 SSO。SAML 2.0 与 SCIM 属明确延期的未来立项。

## 登录流程(identifier-first)

1. 登录面板先请用户输入邮箱(auth-ui `AuthPanel` 的 `identifierFirst` 前置步骤,Portal/参考站点已启用),调用匿名、按对端地址限流的 Core `POST /auth/discover`。
2. Core 按邮箱域名精确匹配"启用中、未归档、已发布到 `client-app` 应用启用中 Realm"的 Connection 声明的 `loginDomains`:
   - 命中且该 Connection `ssoEnforced` → 面板直接跳转该 IdP 的授权地址,不展示本地凭据表单。
   - 命中但未强制 → 该 IdP 作为主按钮展示,本地登录方式保留。
   - 未命中、输入非法或目录暂不可用 → 通用默认应答,面板展示该入口现有登录方式。
3. 发现应答只取决于域名配置,不泄露该域名下账号是否存在;请求体只接受 `{ identifier }`,不接受任何路由参数。
4. IdP 回跳后走统一认证链完成登录。Connection 声明了登录域名时,来自该 IdP 的邮箱断言(email 域命中声明域)被采信为已验证邮箱证明(证明源 `oidc-domain-email`),首次登录即完成企业邮箱绑定(JIT)。

## 强制 SSO(enforced)

域名可标记为 `ssoEnforced`(Connection 级开关,作用于其全部登录域名)。命中 enforced 域名的账号:

- 仅可经声明该域名的 Connection 建立会话;经本地密码、社交、验证码等任何其它路径的登录、注册或绑定尝试,统一链在会话签发前拒绝,返回稳定业务错误码 `ssoRequired`(HTTP 403,响应体 `code: "ssoRequired"`,注册号 200007),不创建会话、不写 Cookie、不完成绑定。
- 服务端判定直查数据库,不读发现缓存;客户端提交的任何路由结论都不可伪造。强制判定优先于账号关联:即使自动关联策略允许,企业邮箱经非强制 Connection 命中已绑定账号也会直接 `ssoRequired`,而不是先挂起关联。
- 平台验证码换绑/绑定邮箱(账号安全)路径同样受控:enforced 域名的邮箱一律拒绝绑定。

防锁死护栏:`ssoEnforced` 缺省关;开启要求该 Connection 先完成一次成功的试登录/真实登录,且即时配置检查通过;enforced 生效期间 `issuer`/`clientId`/`redirectUri` 锁定不可改(需先关闭)。租户应保留一个 enforced 域名之外的 break-glass 管理员账号。

## 管理端配置

入口 `/auth-providers` →「登录方式」分区,编辑标准 OIDC 类方式(仅发布到 `client-app` 的方式参与路由;发布到 `admin-app` 的方式不能声明登录域名):

| 字段 | 说明 |
| --- | --- |
| 登录域名 | 每行一个邮箱域名(小写规范化;通配符、端口、路径非法)。同一应用内启用中的方式之间域名唯一,冲突保存被拒并指明冲突方式;停用/归档即释放域名 |
| 强制 SSO | 开关;开启前要求最近试登录成功;开启后该域名账号只能经此方式登录 |

保存、启停、绑定变更即刻使发现目录缓存失效(至多 30s TTL 兜底)。所有变更写审计;凭据仍走 `runtimeSecret` 加密存储。

## 配置契约

只列 key 名;真实凭据经管理界面写入、Core 加密存储,不进仓库或示例:

- Connection `publicConfig.loginDomains: string[]`:登录邮箱域名声明(精确匹配,不含子域名)。消费策略只承载在方式层——来源(Integration)层不持有同名键,写入会被拒收;来源停用即其派生方式全部不参与路由与强制。
- Connection `publicConfig.ssoEnforced: boolean`:租户级强制 SSO,缺省 `false`(同样只在方式层)。
- Identity Domain `linkPolicy.trustedEmailSources` / `autoLinkEmailSources`:需包含 `oidc-domain-email`,企业 IdP 的声明域名邮箱证明才会被采信为已验证标识。

## 与既有能力的边界

- 与[管理端 SSO](AUTH_ADMIN_SSO.md)同一协议栈,隔离由应用归属数据表达:本能力只对发布到 `client-app` 的方式生效,`admin-app` 行为不受域名策略约束。
- 不声明登录域名的 Connection 不签发邮箱证明:其登录可完成,但不会绑定企业邮箱,属于信任边界的显式语义。
- 精确域名匹配不含子域名;多域名逐行声明。DNS 域名所有权验证为可选的未来增强。
