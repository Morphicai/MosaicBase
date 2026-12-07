# CMS MCP OAuth Skill Specification

## Purpose

指导本地 Agent 使用浏览器 OAuth 和标准 MCP 工具安全地管理 Mosaic Base 内容，避免接触管理员密码、复制易漂移的工具 Schema，并为授权、权限和 revision 错误提供可执行恢复路径。

## Requirements

### Requirement: mosaic-cms skill
SHALL 提供 `.agents/skills/mosaic-cms/SKILL.md`，教 Agent 浏览器登录与 consent、工具调用、常见内容场景和错误恢复。SHALL NOT 让 Agent POST 管理员密码或复刻工具 Schema，参数 SHALL 以实时 tools/list 为准。

#### Scenario: Agent 按 Skill 执行完整场景
- **WHEN** Agent 加载 Skill 并执行“建模型→激活→发文章→查记录”流程
- **THEN** 通过 OAuth + MCP 工具完成真实内容管理闭环

#### Scenario: 浏览器登录且 Agent 不接触密码
- **WHEN** Agent 按 Skill 执行 OAuth 授权
- **THEN** 用户在浏览器完成管理员登录和 consent，Agent 仅处理 localhost 回调与 OAuth token

#### Scenario: 用户拒绝授权
- **WHEN** 浏览器返回 `access_denied`
- **THEN** Skill 指导 Agent 停止调用并请求用户重新授权，不尝试绕过 consent 或索取密码

#### Scenario: token 过期与撤销恢复
- **WHEN** Agent 遇到 access token 过期、refresh 失效或 grant 撤销
- **THEN** 分别使用有效 refresh 续期或重新发起浏览器授权，不重复提交旧 refresh token

#### Scenario: 权限与 revision 错误恢复
- **WHEN** Agent 遇到 HTTP 401、含 `INSUFFICIENT_SCOPE`/`CONTENT_ACCESS_DENIED` 的 MCP 权限错误或 `CONTENT_REVISION_CONFLICT` 工具结果
- **THEN** Skill 指导其分别重新认证、检查 scope/模型 grant，或读取最新 revision 后重试，不把 JSON-RPC HTTP 200 误判为工具成功

#### Scenario: Skill 使用真实协议与分页契约
- **WHEN** Agent 按 Skill 构造 token 请求、创建/更新记录或翻页
- **THEN** 使用 `/oauth/interaction/:uid`、表单编码 token 请求、必需 revision、原样 nextCursor 和真实 state，不复制过期示例

#### Scenario: Skill 不复刻 Schema
- **WHEN** Agent 需要工具名、参数或字段定义
- **THEN** 从 tools/list 的 JSON Schema 获取，Skill 仅保留操作顺序和恢复策略
