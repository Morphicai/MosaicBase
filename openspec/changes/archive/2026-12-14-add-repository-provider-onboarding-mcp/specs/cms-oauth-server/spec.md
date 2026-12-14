# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
