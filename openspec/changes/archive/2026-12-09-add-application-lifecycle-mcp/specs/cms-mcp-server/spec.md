# Spec Delta

## MODIFIED Requirements

### Requirement: Scopes 与实时业务授权
每个工具 SHALL 声明 requiredScope 或 requiredAnyScopes。tools/list SHALL 按 token scopes 过滤，tools/call SHALL 再按目标模型或部署资源强制精确 scope，并实时加载用户角色和权限后调用公共服务执行模型、内置业务或部署授权。

#### Scenario: 用户有权限但 token 无 scope
- **WHEN** 用户拥有写权限但 token 未获得 `platform:content:write`
- **THEN** 自定义写工具不显示，通用写调用对博客返回含 `INSUFFICIENT_SCOPE` 和 `httpStatus=403` 的 MCP 权限错误且不修改数据

#### Scenario: token 有 scope 但无模型 grant
- **WHEN** token 包含所需 scope 但用户对目标 explicit 模型无对应 grant
- **THEN** 返回含 `CONTENT_ACCESS_DENIED` 和 `httpStatus=403` 的 MCP 权限错误，且不读写目标模型数据

#### Scenario: 两层授权均通过
- **WHEN** token 有所需 scope 且用户有目标模型、内置业务或部署资源权限
- **THEN** 通过公共服务执行操作并返回结果

#### Scenario: 权限在授权后变化
- **WHEN** 用户角色、模型 grant、内置业务权限、仓库范围或应用环境权限在 token 签发后被收回
- **THEN** 下一次 tools/call 使用最新权限并拒绝原操作，不复用授权时权限快照

#### Scenario: 管理授权边界不扩大
- **WHEN** token 请求 `platform:content-model:grant`、`platform:content:publish` 或其他未允许 scope，或仅持有某一域的 scopes
- **THEN** 未允许 scope 被拒绝；四个内容 scopes、两个站点 scopes 和两个部署 scopes 不隐式获得未允许能力或彼此的资源权限
