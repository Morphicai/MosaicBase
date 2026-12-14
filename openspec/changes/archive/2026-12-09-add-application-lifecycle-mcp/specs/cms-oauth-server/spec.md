# Spec Delta

## MODIFIED Requirements

### Requirement: OAuth 授权与发现端点
CMS SHALL 提供 AS Metadata、Protected Resource Metadata、authorization、token、registration、revocation 和 introspection 端点。授权码流程 SHALL 强制 PKCE S256，并由同一协议状态机处理 code、grant 和 token，SHALL NOT 保留平行手写协议路径。

#### Scenario: 客户端发现授权能力
- **WHEN** 客户端读取 AS Metadata 和 Protected Resource Metadata
- **THEN** 返回一致的 issuer、端点、MCP resource、授权服务地址、grant types、四个内容 scopes、两个站点 scopes 和两个部署 scopes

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
动态客户端注册 SHALL 仅允许 public client、authorization code/refresh token、response type `code` 和八个允许的 MCP scopes。client SHALL 持久化，authorize/token SHALL 校验已注册记录及精确 redirect URI，并实施注册限频和存储配额。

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

## ADDED Requirements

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
