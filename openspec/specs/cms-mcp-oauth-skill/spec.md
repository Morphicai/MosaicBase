# CMS MCP OAuth Skill Specification

## Purpose

指导本地 Agent 使用浏览器 OAuth 和标准 MCP 工具安全地管理 Mosaic Base 内容，避免接触管理员密码、复制易漂移的工具 Schema，并为授权、权限和 revision 错误提供可执行恢复路径。

## Requirements

### Requirement: mosaic-cms skill
SHALL 提供可由 MCP Resources 读取的 `mosaic-cms` Skill，教 Agent 获取实时指导、浏览器登录与 consent、通用工具、自定义模型、内置博客、站点配置和错误恢复。SHALL NOT 让 Agent POST 管理员密码、复刻工具 Schema 或远程修改 Skill，参数 SHALL 以实时 tools/list 和模型描述为准。

#### Scenario: Agent 按 Skill 执行完整场景
- **WHEN** Agent 加载 Skill 并执行“建模型→激活→发记录→查记录”流程
- **THEN** 通过 OAuth + MCP 工具完成真实自定义内容管理闭环

#### Scenario: Agent 先获取实时指导和 Skill
- **WHEN** Agent 开始 CMS 工作或需要确认当前工具用法
- **THEN** 调用 `cms_get_guidance` 获取当前工作流，并通过返回 URI 使用 resources/read 获取带 revision 的完整 Skill

#### Scenario: Agent 按 Skill 执行内置博客场景
- **WHEN** Agent 执行“发现内置模型→读取分类→按 native schema 创建双语草稿→修订→通用 publish 动作→公开读取”流程
- **THEN** 通过通用工具完成真实内置文章闭环，不创建同名自定义模型或调用专用博客工具替代

#### Scenario: Agent 按 Skill 修改站点配置
- **WHEN** Agent 获得站点 scopes 后读取并修改站点名称、首页文案或 SEO
- **THEN** 使用 `_singleton`、完整配置和当前 revisions 保存并复读验证；涉及语言移除时先通过通用动作预览影响并提交确认

#### Scenario: 浏览器登录且 Agent 不接触密码
- **WHEN** Agent 按 Skill 执行 OAuth 授权
- **THEN** 用户在浏览器完成管理员登录和 consent，Agent 仅处理 localhost 回调与 OAuth token

#### Scenario: 用户拒绝授权
- **WHEN** 浏览器返回 `access_denied`
- **THEN** Skill 指导 Agent 停止调用并请求用户重新授权，不尝试绕过 consent 或索取密码

#### Scenario: 站点工具尚未授权
- **WHEN** 旧 token 无法读取站点模型或调用返回 `INSUFFICIENT_SCOPE`
- **THEN** Skill 指导 Agent 重新发起包含 `platform:site:read/write` 的浏览器 Consent，不用内容 scope 或管理 API 绕过

#### Scenario: token 过期与撤销恢复
- **WHEN** Agent 遇到 access token 过期、refresh 失效或 grant 撤销
- **THEN** 分别使用有效 refresh 续期或重新发起浏览器授权，不重复提交旧 refresh token

#### Scenario: 权限与 revision 错误恢复
- **WHEN** Agent 遇到 HTTP 401、`INSUFFICIENT_SCOPE`/`CONTENT_ACCESS_DENIED`、`CONTENT_REVISION_CONFLICT`/`SITE_REVISION_CONFLICT` 或 `CONTENT_CAPABILITY_UNSUPPORTED`
- **THEN** Skill 指导其重新认证、检查 scope/模型 grant/业务权限、读取最新 revision 或改用模型声明的能力，不把 HTTP 200 误判为工具成功

#### Scenario: Skill 使用真实协议与分页契约
- **WHEN** Agent 构造 token 请求、创建/更新自定义或内置内容、执行动作或翻页
- **THEN** 使用表单编码 token 请求、必需 commandId/revision，并区分自定义 values 与内置 input、各自 cursor 适配和真实 state，不复制过期示例

#### Scenario: Skill 不复刻 Schema
- **WHEN** Agent 需要工具名、参数、字段定义或最新工作流
- **THEN** 从 tools/list、模型描述和 Skill Resource 获取；Skill 只读，更新通过受审资产和新 revision 发布
