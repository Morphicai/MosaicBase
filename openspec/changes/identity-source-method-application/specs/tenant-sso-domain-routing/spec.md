# Spec Delta

## MODIFIED Requirements

### Requirement: Connection 登录域名声明

发布给 client-app 的企业身份源登录方式（LoginMethod）SHALL 可声明其承接的登录邮箱域名集合（如 `corp.com`）。域名 SHALL 以小写规范化主机名保存，拒绝非法格式、通配符与端口路径成分。同一应用内，启用且未归档的声明方之间域名 SHALL 唯一；域名路由仅对 client-app 的方式生效，admin-app 不参与发现应答。声明的唯一权威存放点是登录方式；本变更不做向后兼容，来源层同名旧字段 SHALL 由一次性迁移搬到方式层后移除，读取侧不得保留合并回退。来源停用时其派生方式 SHALL 不参与路由与强制。

#### Scenario: 声明企业域名
- **WHEN** 管理员为某企业 OIDC 方式配置登录域名 `Corp.COM`
- **THEN** 系统规范化为 `corp.com` 保存，该域名在 client-app 的登录请求路由到此方式

#### Scenario: 域名冲突拒绝
- **WHEN** 另一个启用中的 client-app 方式尝试声明相同域名
- **THEN** 保存被拒绝并提示冲突的方式

#### Scenario: 停用即释放
- **WHEN** 持有某域名的方式被停用或归档
- **THEN** 该域名不再参与路由，可被其它方式声明

#### Scenario: 来源声明对派生 Connection 生效
- **WHEN** 执行存量迁移（来源层旧字段搬到派生方式）
- **THEN** 迁移幂等且可对账：迁移后方式层声明与迁移前有效声明逐行一致，来源层字段移除后路由/强制/唯一性只读方式层

#### Scenario: 来源路径不绕过唯一性
- **WHEN** 某域名已被另一启用中方式声明，管理员在新方式上声明同一域名
- **THEN** 保存被拒绝并指出冲突对象；来源层不存在域名写入入口

### Requirement: 声明域名邮箱采信

声明了登录域名的企业 OIDC 方式，其认证事务中 email 域命中声明域名的邮箱断言 SHALL 被采信为已验证邮箱标识证明（证明源 `oidc-domain-email`），首次登录即完成企业邮箱绑定；采信 SHALL NOT 依赖 IdP 签发 `email_verified`（Entra ID 等不签发该声明）。未声明登录域名的方式 SHALL NOT 签发此类邮箱证明，其登录可完成但不绑定企业邮箱。

#### Scenario: 命中声明域的邮箱即绑定
- **WHEN** 员工经声明了 `corp.com` 的企业 OIDC 方式首次登录，IdP 断言邮箱 `alice@corp.com`
- **THEN** 统一链将该邮箱作为已验证标识绑定到新账号，完成 JIT 开户

#### Scenario: 未声明域名不采信
- **WHEN** 某 OIDC 方式未声明任何登录域名，IdP 断言任意邮箱
- **THEN** 登录可完成，但该邮箱不作为已验证标识绑定

### Requirement: 标识符优先发现

系统 SHALL 提供匿名、按 IP 限流的登录发现入口：接收用户输入的标识符，提取邮箱域名，匹配启用中、未归档且已发布到启用中应用入口的 client-app 方式，命中时返回该入口与方式的 SSO 路由及其 enforced 标记，未命中或标识符不含合法邮箱域名时返回通用默认应答。应答 SHALL 只取决于域名配置，不得泄露该域名下账号是否存在；发现入口 SHALL NOT 接受 issuer、回调地址或任意跳转参数。

#### Scenario: 命中企业域名
- **WHEN** 用户输入 `alice@corp.com`，且 `corp.com` 已由启用中的企业 OIDC 方式声明
- **THEN** 应答给出该方式所属应用入口的 SSO 路由，前端据此发起统一认证链的 redirect 登录

#### Scenario: 未命中走默认
- **WHEN** 用户输入的邮箱域名未被任何启用中的方式声明，或输入不是合法邮箱
- **THEN** 应答为默认模式，前端展示该入口现有登录方式

#### Scenario: 不暴露账号存在性
- **WHEN** 同一域名下分别输入已注册与未注册的邮箱
- **THEN** 两种应答的路由结果完全一致

#### Scenario: 限流
- **WHEN** 同一来源 IP 在短时间内超出发现请求配额
- **THEN** 后续请求被限流拒绝，且不改变已配置域名的路由行为

### Requirement: 租户级强制 SSO

方式 SHALL 可标记为 enforced。发现入口命中 enforced 域名时 SHALL 只返回 SSO 路由，不提供本地凭据路径。服务端 SHALL 在统一认证链内执行同一策略：账号的已验证邮箱标识命中 client-app 某启用中方式的 enforced 域名时，该账号在此应用内仅可经此方式建立会话；经任何其它方式的登录、注册或将该域名邮箱绑定为标识的尝试 SHALL 在会话签发前被拒绝，返回稳定业务错误码 `ssoRequired`。强制语义按应用隔离：admin-app 的 enforced 不约束 C 端账号，反之亦然。

#### Scenario: enforced 域名只给 SSO
- **WHEN** 用户输入命中 enforced 域名的邮箱
- **THEN** 发现应答只包含企业 IdP 路由，登录面板不展示密码或验证码表单

#### Scenario: 绕过尝试被服务端拒绝
- **WHEN** 已验证邮箱为 `alice@corp.com`（enforced）的账号尝试经本地密码或社交方式登录
- **THEN** 统一链在签发会话前拒绝，返回 `ssoRequired`，不建立会话、不写 Cookie

#### Scenario: 经强制 Connection 正常放行
- **WHEN** 同一账号经声明该 enforced 域名的企业 OIDC 方式完成认证
- **THEN** 统一链正常完成身份映射并签发平台会话

#### Scenario: 关闭强制即恢复
- **WHEN** 管理员取消该方式的 enforced 标记
- **THEN** 该域名仅作路由提示，本地登录路径恢复可用
