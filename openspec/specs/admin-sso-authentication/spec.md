# admin-sso-authentication Specification

## Purpose
定义管理端经外部身份源(飞书等企业系统)SSO 登录管理后台的行为契约:管理域入口、管理员身份链接与预授权、会话建立、登录入口展示与异常处理。平台仅作为 RP 接入身份源,不对外提供 IdP 能力。

## Requirements

### Requirement: 管理域认证入口与事务隔离
管理端 SSO SHALL 使用管理域 Realm 发起认证事务,事务的 state/nonce/PKCE 保护、回调定位与一次性消费与 C 端事务一致。管理域 Realm SHALL NOT 接受 C 端入口的会话建立请求,C 端 Realm SHALL NOT 用于建立管理会话;域不匹配的请求 SHALL 明确拒绝。

#### Scenario: 管理域发起登录
- **WHEN** 管理后台为已发布管理域来源发起 SSO 登录
- **THEN** 创建带过期时间的一次性事务并跳转到身份源授权页,事务不泄露私有凭据

#### Scenario: 跨域拒绝
- **WHEN** 以 C 端 Realm 的回调或事务尝试建立管理会话
- **THEN** 请求被拒绝且不签发任何管理身份

### Requirement: 管理员身份链接与预授权
SSO 登录 SHALL NOT 自动创建管理员账号。外部身份 SHALL 链接到已存在的管理员账号后才能建立管理会话;链接 SHALL 由超管预授权(预绑定)或按受控的首次登录绑定流程完成,具体策略在管理域配置中显式声明。预授权 SHALL 支持两种登记形态:完整登记(登记时即持有 issuer 与 subject)与邀请制待认领(登记时以受邀邮箱为 join key,subject 待受邀人首登回调时回填钉死,回填规则见 admin-invitation-onboarding)。未链接、被停用或无权限的身份 SHALL 收到明确的中英文反馈且不建立会话。

#### Scenario: 已链接身份登录
- **WHEN** 外部身份已链接到启用状态的管理员账号
- **THEN** 认证完成后按该账号的角色与权限建立管理会话

#### Scenario: 未预授权身份
- **WHEN** 外部身份未链接任何管理员账号且策略不允许首次绑定
- **THEN** 返回明确的未授权反馈,不创建账号、不建立会话

#### Scenario: 待认领预绑定的首登钉死
- **WHEN** 外部身份首登回调且存在以该已验证邮箱为 join key 的待认领预绑定
- **THEN** 系统将该 (connection, issuer, subject) 回填到该预绑定行并转为已链接,随后按已链接身份建立会话

### Requirement: feishu-web 身份源驱动
系统 SHALL 提供飞书网页登录的内置 Driver(授权码 + 用户信息获取的非 OIDC 形态),配置字段、密钥只写不读与启停语义遵循既有 Driver 契约。驱动 SHALL 校验授权响应的防重放参数,身份源错误 SHALL NOT 被当作"身份不存在"返回给登录者,也不在响应中回显上游敏感细节。当应用已开通飞书邮箱读取权限且 userinfo 返回邮箱时,驱动 SHALL 产出已验证邮箱证明(proof source `feishu-tenant-email`),供身份域可信来源白名单采信;未开通权限或未返回邮箱时 SHALL NOT 产出该证明,也 SHALL NOT 因此报错。

#### Scenario: 正常飞书登录
- **WHEN** 管理员在飞书授权页同意并回调平台
- **THEN** 平台获取并验证飞书身份,进入链接判定与会话建立流程

#### Scenario: 上游故障
- **WHEN** 飞书接口不可用或返回错误
- **THEN** 登录者看到可重试的通用失败反馈,管理端审计记录真实原因

#### Scenario: 已授权邮箱时产出证明
- **WHEN** 飞书应用开通了邮箱读取权限且 userinfo 返回 email
- **THEN** 验证身份携带 proof source 为 `feishu-tenant-email` 的已验证邮箱证明,邀请制认领等下游消费方可在身份域白名单采信后使用

#### Scenario: 未授权邮箱权限
- **WHEN** 飞书应用未开通邮箱读取权限
- **THEN** 登录照常完成,不产出邮箱证明,不报错;依赖邮箱证明的下游流程(如邀请钉死)按证明缺失处理

### Requirement: 登录入口展示与配置
管理后台登录页 SHALL 仅在管理域 Realm 发布了启用的 SSO 来源时展示对应入口,展示名称与顺序来自发布配置。后台认证管理界面 SHALL 支持管理域来源的配置、发布、启停,沿用密钥只写不读与修订冲突(409)语义。配置变更 SHALL 即时生效,不要求重启。

#### Scenario: 未发布来源
- **WHEN** 管理域没有启用中的 SSO 来源
- **THEN** 登录页只展示密码登录,不暴露任何已配置但未发布的来源信息

### Requirement: SSO 会话与密码会话同权同责
经 SSO 建立的管理会话 SHALL 具有与密码登录相同的服务端会话状态、吊销与自省语义。管理员改密、被重置、被停用或删除时,其经 SSO 建立的会话 SHALL 同步失效;身份源来源被停用或吊销时,按既有会话失效规则处理。

#### Scenario: 管理员被停用
- **WHEN** 超管停用某管理员账号
- **THEN** 该账号所有 SSO 会话立即不能通过平台校验,再次 SSO 登录被拒绝

#### Scenario: 来源停用
- **WHEN** 管理域某身份源被停用并选择吊销会话
- **THEN** 经该来源建立的管理会话失效,其它来源的会话不受影响

### Requirement: IdP 自证邮箱证明（oidc-verified-email）
generic-oidc Driver 在 IdP 于 id_token 或 userinfo 显式签发 `email_verified: true` 且携带 `email` 时，SHALL 产出已验证邮箱证明（source `oidc-verified-email`，method `oidc-email-verified`，evidenceRef `verified-oidc-id-token`）；IdP 未签发或签发 `false` 时 SHALL NOT 产出该证明。该证明的采信 SHALL 由身份域可信来源白名单显式决定。管理完成泳道禁止声明登录域名，该证明源是管理域经 generic-oidc 邀请钉死的唯一邮箱证明形态；既有 `oidc-domain-email`（域名声明信任锚）语义不变。

#### Scenario: IdP 签发 email_verified 时产出证明
- **WHEN** Slack 等 IdP 的 id_token 携带 `email` 且 `email_verified: true`，Connection 未声明 loginDomains
- **THEN** 完成身份携带 source 为 `oidc-verified-email` 的邮箱证明，邀请认领可采信（白名单登记后）

#### Scenario: IdP 未签发 email_verified 时不产出
- **WHEN** IdP 的断言携带 `email` 但无 `email_verified` 或其值为 `false`
- **THEN** 不产出邮箱证明，邀请认领按证明缺失路径拒绝（严格策略下）

#### Scenario: 证明形态精确准入
- **WHEN** 证明的 source/method/evidenceRef 任一项与约定形态不符，或上游 issuer/subject 与身份不一致
- **THEN** 运行期准入闸拒绝（400），不进入链接判定

#### Scenario: Google 预设路径不受影响
- **WHEN** Google 预设连接（含 Auth0 google-oauth2）完成认证
- **THEN** 邮箱证明仍按既有 `google-id-token`/`auth0-google-social` 分支产出，未分类连接不产出 Google 系证明与 canonical 身份
