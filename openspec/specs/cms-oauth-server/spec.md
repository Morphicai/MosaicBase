# CMS OAuth Server Specification

## Purpose

为本地 Agent 和标准 OAuth 客户端提供安全、可撤销、可持久化的 CMS 授权能力，使用户无需把管理员密码交给 Agent，也能以明确的 scope 和固定资源边界访问 MCP。

## Requirements

### Requirement: OAuth 授权与发现端点
CMS SHALL 提供 AS Metadata、Protected Resource Metadata、authorization、token、registration、revocation 和 introspection 端点。授权码流程 SHALL 强制 PKCE S256，并由同一协议状态机处理 code、grant 和 token，SHALL NOT 保留平行手写协议路径。

#### Scenario: 客户端发现授权能力
- **WHEN** 客户端读取 AS Metadata 和 Protected Resource Metadata
- **THEN** 返回一致的 issuer、端点、MCP resource、授权服务地址、grant types、四个内容 scopes、两个站点 scopes、两个部署生命周期 scopes 和一个部署 bootstrap scope

#### Scenario: 客户端使用 PKCE 换取 token
- **WHEN** 客户端提交有效 authorization code、匹配的 code_verifier、已注册 client 和 redirect URI
- **THEN** 返回 access token 与 refresh token，且 authorization code 不能再次成功交换

#### Scenario: 弱 PKCE 被拒绝
- **WHEN** 授权请求使用 `plain` 或缺少有效 S256 code challenge
- **THEN** 拒绝授权且不签发 authorization code

#### Scenario: 授权码重放撤销授权
- **WHEN** 已消费的 authorization code 被再次提交
- **THEN** 拒绝请求并撤销关联 grant 已签发的 token

### Requirement: 浏览器登录与明确授权
未登录用户 SHALL 在浏览器中复用现有管理员认证和登录保护。consent SHALL 展示已注册 client 身份、redirect URI 和申请 scopes；接受或拒绝均 SHALL 绑定原 interaction，Agent SHALL NOT 接收管理员密码。

#### Scenario: 用户登录并接受授权
- **WHEN** 用户通过现有管理员登录并在 consent 页确认 scopes
- **THEN** 原 interaction 完成并仅向已注册 redirect URI 返回 authorization code

#### Scenario: 用户拒绝授权
- **WHEN** 用户在 consent 页拒绝
- **THEN** 返回 `access_denied` 且不签发 authorization code

#### Scenario: 跨 interaction 重放被拒绝
- **WHEN** 登录或 consent 参数被用于另一个 interaction
- **THEN** 拒绝请求且不建立新 grant

#### Scenario: Agent 不接触管理员密码
- **WHEN** Agent 按标准流程发起授权
- **THEN** 管理员凭据只在浏览器与 CMS 认证入口之间提交，Agent 仅处理回调和 OAuth token

### Requirement: 动态客户端持久化与安全策略
动态客户端注册 SHALL 仅允许 public client、authorization code/refresh token、response type `code` 和九个允许的 MCP scopes。client SHALL 持久化，authorize/token SHALL 校验已注册记录及精确 redirect URI，并实施注册限频和存储配额。

#### Scenario: 已注册 loopback client 完成授权
- **WHEN** public client 使用已登记的受控 loopback callback 和 S256 发起授权
- **THEN** 接受请求并在授权后仅回调该登记 URI

#### Scenario: 客户端注册站点 scopes
- **WHEN** public client 在 DCR 中申请 `openid`、四个内容 scopes、两个站点 scopes、两个部署生命周期 scopes 或部署 bootstrap scope
- **THEN** 注册只接受明确列出的 scopes，最终权限仍以 Consent、resource grant 和实时业务授权为准

#### Scenario: 未注册 client 被使用
- **WHEN** authorize 或 token 请求使用不存在、已撤销或与登记信息不符的 client
- **THEN** 拒绝请求且不签发 code 或 token

#### Scenario: redirect URI 必须精确匹配
- **WHEN** 请求的 redirect URI 与注册值存在路径、query、host 或 scheme 差异
- **THEN** 拒绝请求且不重定向到该 URI

#### Scenario: 不安全 redirect URI 被拒绝注册
- **WHEN** DCR 使用非受控 HTTP、userinfo、fragment 或其他非 loopback/HTTPS URI
- **THEN** 拒绝注册且不保存 client

#### Scenario: DCR 滥用被限制
- **WHEN** 同一来源超过注册限频或存储配额
- **THEN** 返回限频或配额错误且不继续创建 client

### Requirement: 稳定公开身份与签名状态
生产启用 OAuth/MCP 时 SHALL 显式配置固定 issuer 和 MCP resource，包括显式 loopback 本地验收。安全标识 SHALL NOT 随未受信 Host 或转发头变化，签名密钥 SHALL 持久化且不得进入日志。

#### Scenario: 代理请求不改变 issuer 和 resource
- **WHEN** 同一实例收到不同 Host 或 X-Forwarded-Host 的 metadata 请求
- **THEN** 返回配置的固定 issuer 与 MCP resource，不信任未受信代理头

#### Scenario: 生产缺少公开身份配置
- **WHEN** 任意生产部署启用 OAuth/MCP 但未显式配置固定 issuer 或 MCP resource
- **THEN** 启动或启用检查明确失败并指出缺失配置，不以默认 loopback 或请求 Host 生成公开身份

#### Scenario: 容器重启保持签名状态
- **WHEN** Core 或单镜像容器按既有持久化卷重启
- **THEN** 签名状态与已登记 client/grant 按配置保持可用，日志不出现私钥或 token

### Requirement: Token family 双向隔离
Admin、embed、OAuth access、refresh、ID 和 service token SHALL 按类型、audience、用途和允许入口区分。MCP 只接受面向固定 MCP resource 的有效 OAuth access token，管理 API SHALL 拒绝其他 token family。

#### Scenario: OAuth token 不能调用管理 API
- **WHEN** OAuth access token 直接调用普通管理 API
- **THEN** 拒绝请求，即使其中包含有效用户 id 或 scope

#### Scenario: 管理员或 embed token 不能调用 MCP
- **WHEN** admin 会话或 embed token 作为 Bearer token 调用 `/mcp`
- **THEN** 返回 401 且不执行工具

#### Scenario: embed token 保持专用入口可用
- **WHEN** 有效 embed token 调用其允许的 embed 入口
- **THEN** 正常接受，同时拒绝其进入普通管理 API 和 MCP

#### Scenario: 错误 audience 或类型被拒绝
- **WHEN** token 缺少所需 type/audience，或 audience 不是固定 MCP resource
- **THEN** MCP、管理校验和 introspection 均按各自入口拒绝，不仅凭自报 payload 字段放行

### Requirement: Token 生命周期与撤销
authorization code SHALL 60 秒过期且一次性使用，access token SHALL 1 小时过期，refresh token SHALL 30 天过期并轮换。grant SHALL 关联用户、client、credentialVersion 和来源 epoch，并在凭据或来源失效时撤销。

#### Scenario: access 过期后正常续期
- **WHEN** access token 自然过期且关联 grant 仍有效
- **THEN** MCP 拒绝旧 access token，有效 refresh token 可换取新 token 对

#### Scenario: refresh 正常轮换
- **WHEN** 有效 refresh token 成功续期
- **THEN** 旧 refresh token 失效并返回新的 access/refresh token，grant 本身保持有效

#### Scenario: refresh 重放撤销 grant
- **WHEN** 已轮换的 refresh token 被再次使用
- **THEN** 拒绝请求并撤销整个 grant，关联 access 和后续 refresh 均失败

#### Scenario: 改密或重置后 token 失效
- **WHEN** 用户 credentialVersion 因改密或重置发生变化
- **THEN** 旧 access、refresh 和 introspection 结果立即失效

#### Scenario: 停用账号或禁用来源后 token 失效
- **WHEN** 用户被停用，或关联身份来源被禁用、解绑或 epoch 改变
- **THEN** 关联 grant 被撤销，旧 access 和 refresh 均失败

### Requirement: 协议状态持久化与并发一致性
授权、client、grant 和 token 状态 SHALL 持久化。code consume 和 refresh rotation SHALL 具有原子语义，过期清理 SHALL 使用数据库原生条件，且全部迁移 SHALL 支持 SQLite、PostgreSQL 15 和 MySQL 8.0。

#### Scenario: 并发授权码交换
- **WHEN** 两个请求并发交换同一 authorization code
- **THEN** 至多一个请求成功，失败方返回 `invalid_grant`，且关联 grant 及已签发 token 被撤销

#### Scenario: 并发 refresh
- **WHEN** 两个请求并发使用同一 refresh token
- **THEN** 至多一个正常轮换，竞争失败和后续重放均撤销关联 grant，不返回普通服务器错误

#### Scenario: 数据库迁移可执行
- **WHEN** 在 SQLite、PostgreSQL 15 或 MySQL 8.0 执行和回滚本模块迁移
- **THEN** 表、索引、自增主键和时间字段符合各数据库语义，PostgreSQL 时间列使用 `timestamp`，不依赖运行时 synchronize

#### Scenario: 过期状态被生产任务清理
- **WHEN** 生产清理任务处理过期 protocol model 和应用 grant state
- **THEN** 仅删除符合过期条件的行，保留有效状态和永久 Client，并具有重入保护和失败告警

### Requirement: 开发数据迁移与旧实现退出
协议实现切换 SHALL NOT 保留长期双协议运行分支。可清理本模块开发/测试 client、grant 和 token 后重新授权，但 SHALL NOT 清除用户、角色、内容或其他模块数据；部署回滚 SHALL 使用不可变旧镜像。

#### Scenario: 协议库验收通过后的旧路径清理
- **WHEN** 新协议路径通过授权、token、MCP、refresh 和撤销回归
- **THEN** 删除旧手写 OAuth code/PKCE/grant/token 状态机及仅供旧路径使用的分支

#### Scenario: 开发 OAuth 数据不兼容
- **WHEN** 新存储不兼容旧开发 token 或 client
- **THEN** 仅清理 OAuth 本模块数据并要求重新授权，其他业务数据保持不变

#### Scenario: 部署需要回滚
- **WHEN** 新镜像未通过验收或出现阻断故障
- **THEN** 按记录的备份和版本回滚到不可变旧镜像，不启用运行时双协议兼容开关

### Requirement: Introspection 与撤销的 client 归属
introspection 和 revocation SHALL 同时执行协议库 client 归属策略与 Mosaic 当前 grant、用户、client、来源状态校验，SHALL NOT 因自定义策略而允许 public client 操作其他 client 的 token。

#### Scenario: 跨 client introspection 被拒绝
- **WHEN** public client B 使用属于 client A 的 access 或 refresh token 调 introspection
- **THEN** 返回 inactive，不泄露 sub、scope、client_id、audience 或有效期

#### Scenario: 跨 client revocation 被拒绝
- **WHEN** public client B 尝试撤销 client A 的 token
- **THEN** 拒绝撤销且 client A 的 grant 不受影响

#### Scenario: 当前状态参与 introspection
- **WHEN** token 的 type/resource 错误，或 grant、用户、client、来源状态已失效
- **THEN** introspection 返回 inactive，不仅凭协议模型仍存在而返回 active

### Requirement: Client 当前状态与级联撤销
MCP access 校验 SHALL 重新确认 client 当前存在且允许使用。应用 SHALL 提供受控 client 撤销能力并级联撤销其 grant，不要求专门 Admin 页面。

#### Scenario: client 撤销后旧 access 失效
- **WHEN** client 已有有效 access token，随后该 client 被撤销
- **THEN** 下一次 MCP 请求返回 401，不执行任何工具

#### Scenario: client 撤销后 refresh 和 introspection 失效
- **WHEN** client 被撤销后使用旧 refresh 或 introspection
- **THEN** refresh 返回 `invalid_grant`，introspection 返回 inactive，关联 grant 不可继续使用

### Requirement: 管理员登录保护与充分知情 Consent
OAuth interaction SHALL 复用管理员密码/SSO、登录挑战和现有会话，不得创建被丢弃的 Admin session。Consent SHALL 展示已注册 client 身份、精确 redirect URI 和 scopes。当 issuer 与 Admin 使用不同 hostname 时，部署 SHALL 显式配置二者最窄共享父域，仅将短期签名 interaction cookie 限定到该父域；Portal 的 resume cookie SHALL 保持 host-only，生产缺少有效共享域时 SHALL 启动失败。

#### Scenario: Portal 与 Admin 使用不同 hostname
- **WHEN** 管理员从 Portal 授权入口跳转到独立 Admin hostname 并完成现有会话交接
- **THEN** Admin BFF 可凭共享父域的签名 interaction cookie 恢复原 interaction，Portal 仍只使用自己的 host-only resume cookie

#### Scenario: 登录挑战后仍能授权
- **WHEN** 用户因连续密码失败进入 challengeRequired，随后完成有效挑战和登录
- **THEN** 原 interaction 可继续，不以无效凭据或服务器错误阻断合法授权

#### Scenario: 复用现有管理员会话
- **WHEN** 管理员已有有效密码或 SSO 会话并发起 OAuth 授权
- **THEN** interaction 复用其身份和来源状态，不重复创建孤立 Admin session

#### Scenario: Consent 展示回调与客户端身份
- **WHEN** 用户进入 Consent 页面
- **THEN** 页面显示经转义的 client_name、client_id、本次精确 redirect_uri 和申请 scopes，可接受或拒绝

### Requirement: 站点配置授权独立确认
站点配置读写 SHALL 使用独立的 `platform:site:read` 与 `platform:site:write` scopes。Consent SHALL 以可理解的文案分别展示站点读取和修改权限，同时保留实际 scope 供核对。

#### Scenario: 用户只授权内容权限
- **WHEN** client 仅申请四个内容 scopes
- **THEN** Consent 不宣称获得站点配置能力，签发的 token 不包含站点 scopes

#### Scenario: 用户授权站点配置修改
- **WHEN** client 申请 `platform:site:write` 且用户接受 Consent
- **THEN** Consent 明确说明可修改站点名称、首页文案、SEO 与语言策略，resource grant 包含该站点 scope

### Requirement: 旧授权不自动获得站点能力
在站点 scopes 引入前签发的 token SHALL 保持原授权范围。资源服务端 SHALL NOT 因服务器新增工具或 scopes 而把旧 token 解释为拥有站点配置权限。

#### Scenario: 旧 token 调用站点工具
- **WHEN** 只有四个内容 scopes 的有效旧 token 请求站点配置工具
- **THEN** tools/list 不返回站点工具，强行调用返回 `INSUFFICIENT_SCOPE`，配置不被读取或修改

#### Scenario: 重新授权后获得站点能力
- **WHEN** 用户通过新 Consent 明确授予所需站点 scopes
- **THEN** 新 token 的 resource grant 和 MCP scope 投影包含这些 scopes，旧授权是否撤销按既有生命周期策略处理

### Requirement: 部署生命周期授权独立确认
部署读写 SHALL 使用独立的 `platform:deploy:read` 与 `platform:deploy:write` scopes。Consent SHALL 分别说明读取部署资源与注册、授权、部署、启停应用的风险，并展示实际 scope；write SHALL NOT 隐式包含 read。

#### Scenario: 客户端只申请部署读取
- **WHEN** client 申请并接受 `platform:deploy:read` 但未申请部署写 scope
- **THEN** token 只包含部署读 scope，只能发现只读部署工具，不能注册、授权、触发或启停

#### Scenario: 完整部署工作流明确授权
- **WHEN** client 申请两个部署 scopes 且用户在 Consent 接受
- **THEN** resource grant 包含这两个 scopes，工具仍要求对应的实时业务权限和应用环境授权

#### Scenario: 部署 scope 不替代内容或站点授权
- **WHEN** token 只有部署 scopes
- **THEN** 不显示 `cms_*` 工具，也不能读取或修改内容、站点配置或 Skill

### Requirement: 旧授权不自动获得部署能力
在部署 scopes 引入前签发的 token SHALL 保持原授权范围。资源服务端 SHALL NOT 因服务器新增工具、scopes 或同名业务权限码而把旧 token 解释为拥有部署能力。

#### Scenario: 旧 token 调用部署工具
- **WHEN** 只有既有内容或站点 scopes 的有效 token 请求部署工具
- **THEN** tools/list 不返回部署工具，强行调用返回 `INSUFFICIENT_SCOPE`，部署数据不被读取或修改

#### Scenario: 重新授权后获得部署能力
- **WHEN** 用户通过新 Consent 明确授予所需部署 scopes
- **THEN** 新 token 的 resource grant 和 MCP scope 投影包含这些 scopes，实时权限不足仍会被拒绝

### Requirement: 部署 bootstrap 授权独立确认
仓库连接和 Target 初始化 SHALL 使用独立 `platform:deploy:bootstrap` scope。Consent SHALL 单独说明其可登记基础设施凭据、配置连接和创建/启用 Target 的高权限风险，并展示实际 scope；它 SHALL NOT 隐式包含部署 read/write。bind 的受治理例外见 deployment-onboarding-mcp。

#### Scenario: 客户端只申请部署生命周期权限
- **WHEN** client 申请并接受 platform:deploy:read 或 platform:deploy:write 但未申请 bootstrap
- **THEN** token 不包含 bootstrap，start/advance/Target 等 bootstrap 写工具不可见且直接调用返回 INSUFFICIENT_SCOPE；deploy write 仅可按 bind 例外显示和调用 bind

#### Scenario: 管理员明确授权 bootstrap
- **WHEN** client 申请 platform:deploy:bootstrap 且当前超级管理员在独立 Consent 项中接受
- **THEN** resource grant 只增加该 scope；除 bind 的 deploy write + operator + namespace 例外外，每次 setup 写调用仍要求实时 bootstrap 业务权限和超级管理员状态

#### Scenario: bootstrap 不扩大应用部署能力
- **WHEN** token 只有 bootstrap scope
- **THEN** 可发现 setup 工具但不能读取应用/部署历史、注册应用、触发部署或启停应用，除非另行获得对应生命周期 scope 和业务权限

#### Scenario: 普通 deploy write 只获得 bind 工具面
- **WHEN** client 只有 platform:deploy:write 且用户是当前连接 operator 和所选 namespace 的授权操作者
- **THEN** tools/list 可显示 deploy_bind_repository 并按实时权限绑定，但不显示 start/advance，也不允许修改 operatorIds 或 Target

### Requirement: 旧授权和普通部署写权限不自动获得 bootstrap
在 bootstrap scope 引入前签发的 token SHALL 保持原授权范围。资源服务端 SHALL NOT 因新增工具、Provider/Driver、同名业务权限或用户是 operator 而把旧 token 或普通 deploy write 解释为具有初始化能力。

#### Scenario: 旧 token 调用 setup 写工具
- **WHEN** 只有既有内容、站点或部署 scopes 的有效 token 启动或推进 setup
- **THEN** tools/list 不返回 start/advance/Target 等 bootstrap 写工具，强行调用返回 INSUFFICIENT_SCOPE，不创建流程、秘密、连接或 Target；已有 deploy write 仍只获得 bind 例外

#### Scenario: 重新授权只增加明确选择的能力
- **WHEN** 用户通过新 Consent 授予 bootstrap 而未授予部署 read/write
- **THEN** 新 token 仅增加 bootstrap，旧授权是否撤销按既有生命周期策略处理，实时权限不足仍会被拒绝

### Requirement: C 端认证配置的独立 OAuth 授权
MCP 授权服务 SHALL 独立公布 `platform:auth:read` 和 `platform:auth:write`，并明确说明读取、配置及发布的权限。站点、CMS 和应用交付 scopes SHALL 保持现有权限边界。

#### Scenario: 已有站点授权的客户端
- **WHEN** 持有站点或交付 scopes 的客户端首次请求认证配置权限
- **THEN** 认证 scopes 需要 OAuth 同意，现有授权继续按原范围使用
