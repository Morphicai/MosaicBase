# CMS OAuth Server Spec Delta

## ADDED Requirements

### Requirement: C 端认证配置的独立 OAuth 授权
MCP 授权服务 SHALL 独立公布 `platform:auth:read` 和 `platform:auth:write`，并明确说明读取、配置及发布的权限。站点、CMS 和应用交付 scopes SHALL 保持现有权限边界。

#### Scenario: 已有站点授权的客户端
- **WHEN** 持有站点或交付 scopes 的客户端首次请求认证配置权限
- **THEN** 认证 scopes 需要 OAuth 同意，现有授权继续按原范围使用
