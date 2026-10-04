# better-auth-provider-service Specification

## Purpose
以可独立运行的 Better Auth OIDC 服务检验自定义供应商接入平台的完整边界，使供应商保有自己的认证账号和会话，而平台继续拥有稳定业务用户、Domain 归属、安全策略与业务会话。

## Requirements

### Requirement: 独立标准身份服务

Better Auth SHALL 作为独立进程 OIDC IdP，通过 Code/PKCE、固定客户端/回调及非对称 JWKS 接入；平台 SHALL 保留 ClientUser/RCAM/Session，不把库 Cookie/token 当业务凭据。平台无需私有 callback ticket 桥。

#### Scenario: 本地供应商闭环
- **WHEN** 用户在真实固定版本供应商服务完成本地登录并标准回调
- **THEN** 平台核验供应商 issuer/sub，再归属稳定 userId 和发业务 Cookie

#### Scenario: 平台归属拒绝
- **WHEN** 供应商已成功但 RCAM 因冲突拒绝
- **THEN** 没有平台业务会话，记录失败；合法供应商账号不自动删除

### Requirement: 私有存储与域边界

供应商 SHALL 自管 core/插件账号、会话、授权和签名密钥数据；结构 SHALL 只由统一 TypeORM 迁移维护。平台 Domain SHALL 分别映射业务账号；凭据隔离需求 SHALL 用独立供应商实例，不以未验收 scoped Adapter 承诺隔离。标准 email 要求 SHALL NOT 改变原生 username 能力。

#### Scenario: 相同账号在不同 Domain
- **WHEN** 两个 Realm 指向不同 Domain 但用同一供应商账号
- **THEN** 平台分别归属，不把供应商 email 唯一范围提升为全平台唯一

#### Scenario: 数据库启动
- **WHEN** SQLite 或 MySQL 已运行同一 TypeORM 迁移
- **THEN** 完整 core/OIDC/JWT 插件 schema 可用，不再执行库 migrate/synchronize

#### Scenario: 原生用户名
- **WHEN** 原生仅用户名用户登录
- **THEN** 无需新增邮箱或 Better Auth Account

### Requirement: 真实方式与公开能力

首个入口 SHALL 在只证明供应商身份时标作托管供应商登录。独立 Google 路径及原始锚点 SHALL 在精确方式/当前证明验收后发布；hint 或历史 linked list SHALL NOT 作为该证据。库侧未经验证的邮箱隐式关联 SHALL 不被提升为平台可信联系方式。

#### Scenario: 不透明 IdP
- **WHEN** OIDC 仅能证明 Better Auth account
- **THEN** 展示供应商入口，不宣称独立 Google 已有效

#### Scenario: 同邮箱未关联
- **WHEN** 保守关联策略下供应商拒绝新的未链接身份
- **THEN** 提供供应商安全补证或受控拒绝，不从错误页创建平台身份证明

### Requirement: 可信证明与无密码账号建立
供应商 SHALL 签署本次联系证明和账号安全版本，SHALL NOT 把历史验证标记或客户端字段当成本次证明。无密码账号 SHALL 根据真实能力提供近期认证后的密码建立入口。

#### Scenario: OTP 用户建立密码
- **WHEN** 用户完成近期邮箱 OTP 并在账号页建立密码和用户名
- **THEN** 新用户名密码可登录并归属相同账号，未验证或过期请求被拒绝

### Requirement: 精确本次方式的 OIDC 证明
精确方式登录 SHALL 使用标准 Code/PKCE/nonce 与供应商签名结果。声明 SHALL 来自本次实际认证会话，平台 SHALL 核验所选方式与版本。提示参数、历史已关联账号或未签名 UI 通知 SHALL NOT 作为证明。

#### Scenario: 用户选择 Google
- **WHEN** SDK 以精确 connectionKey 选择 Google 且实际完成该方式
- **THEN** 平台核验同一事务的已签名方式声明，并按供应商稳定 subject 归属 userId 与 Session

#### Scenario: 错误方式或配置变化
- **WHEN** 用户实际使用另一方式、结果缺少当前证明或设置已改变
- **THEN** 拒绝签发平台会话，不静默切换到其它登录方式

### Requirement: 默认供应商配置
已配对且检查通过的 Better Auth SHALL 能作为默认 Realm 的默认供应商。自动初始化 SHALL 使用显式部署配置且幂等，不硬编码秘密或覆盖管理员已经选择的默认路径。

#### Scenario: 首次接入
- **WHEN** 服务端显式提供默认 Better Auth 部署配置且检查成功
- **THEN** 平台创建来源和默认发布路径，可在现有后台继续管理

#### Scenario: 初始化重试
- **WHEN** 初始化重试或管理员已选择默认路径
- **THEN** 不产生重复来源、不覆盖已选择默认或重建用户

### Requirement: 常用认证方式管理
供应商 SHALL 提供常用第三方、用户名密码、邮箱验证码、Magic Link、手机验证码和 Passkey 的配置与运行能力，并提供各自所需字段、帮助链接、稳定 key、slug、name、icon。新方式默认关闭；公开目录 SHALL 只包含已开启且配置完整的方式。

#### Scenario: 配置社交登录
- **WHEN** 管理员保存有效的方式配置并开启
- **THEN** 运行实例加载该方式，目录可发现、导入、发布，未保存秘密不出现在响应中

#### Scenario: 未配置发送通道
- **WHEN** 管理员尝试开启需要邮件或短信但通道缺失的方式
- **THEN** 返回可理解的配置错误，不将该方式发布为可执行

### Requirement: 多种托管交互与业务会话
供应商 SHALL 提供对应登录交互，验证实际凭据后才创建会话并签署真实方式声明。验证码和链接 SHALL 单次使用且有过期约束，失败或停用后 SHALL NOT 签发平台会话。Passkey SHALL 支持已登录用户登记、登录和删除。

#### Scenario: 邮箱与手机验证码
- **WHEN** 用户收到验证码并完成验证
- **THEN** 对应供应商身份通过标准回调归属平台账号；错误验证码不能完成认证

#### Scenario: Magic Link
- **WHEN** 用户点击有效且未使用的邮件链接
- **THEN** 完成该方式认证并继续原项目授权；已使用或失效链接不能再次完成认证

#### Scenario: 精确方式
- **WHEN** 登录返回的方法不等于 SDK 指定的方式或配置版本发生改变
- **THEN** 平台拒绝会话签发

### Requirement: 邮箱账号生命周期
供应商 SHALL 在配置邮件通道后支持验证邮箱和找回密码，并由管理员控制注册与邮箱验证要求。

#### Scenario: 重置密码
- **WHEN** 用户通过有效恢复链接设置新密码
- **THEN** 新密码可登录，旧密码被拒绝，页面能返回登录入口
