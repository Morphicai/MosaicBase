# Spec Delta

## ADDED Requirements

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

## MODIFIED Requirements

### Requirement: OAuth 授权与发现端点
CMS SHALL 提供 AS Metadata、Protected Resource Metadata、authorization、token、registration、revocation 和 introspection 端点。授权码流程 SHALL 强制 PKCE S256，并由同一协议状态机处理 code、grant 和 token，SHALL NOT 保留平行手写协议路径。

#### Scenario: 客户端发现授权能力
- **WHEN** 客户端读取 AS Metadata 和 Protected Resource Metadata
- **THEN** 返回一致的 issuer、端点、MCP resource、授权服务地址、grant types、四个内容 scopes 和两个站点 scopes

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
动态客户端注册 SHALL 仅允许 public client、authorization code/refresh token、response type `code` 和六个允许的 MCP scopes。client SHALL 持久化，authorize/token SHALL 校验已注册记录及精确 redirect URI，并实施注册限频和存储配额。

#### Scenario: 已注册 loopback client 完成授权
- **WHEN** public client 使用已登记的受控 loopback callback 和 S256 发起授权
- **THEN** 接受请求并在授权后仅回调该登记 URI

#### Scenario: 客户端注册站点 scopes
- **WHEN** public client 在 DCR 中申请 `openid`、四个内容 scopes 和两个站点 scopes
- **THEN** 注册被接受，最终权限仍以 Consent、resource grant 和实时业务授权为准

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
