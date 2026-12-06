# Spec Delta

## ADDED Requirements

### Requirement: mosaic-cms skill
SHALL 提供 `.agents/skills/mosaic-cms/SKILL.md`，教 agent 浏览器登录（不 POST 账号密码）、工具调用流程、常见场景（评估→建模型→发文章→查记录）、错误处理。SHALL 不复刻工具 schema（交给 `tools/list`），错误码 SHALL 引用真实值（`CONTENT_REVISION_CONFLICT` 等）。

#### Scenario: agent 按 skill 执行完整场景
- **WHEN** agent 加载 skill 并执行"建模型→激活→发文章→查记录"流程
- **THEN** 通过 MCP 工具完成完整内容管理闭环

#### Scenario: 浏览器登录（不 POST 账号密码）
- **WHEN** agent 按 skill 执行 OAuth 授权
- **THEN** 用户在浏览器完成登录和授权，agent 只接收 localhost 回调的 token

#### Scenario: 错误处理指引
- **WHEN** agent 遇到 403（无权限）、401（token 过期）、`CONTENT_REVISION_CONFLICT`（revision 冲突）
- **THEN** skill 提供对应的处理指引（重新授权 / refresh 续期 / 先读最新 revision）

#### Scenario: skill 不复刻 schema
- **WHEN** agent 需要工具参数
- **THEN** 从 `tools/list` 的 JSON Schema 获取（skill 只教流程，不复制会漂移的接口清单）
