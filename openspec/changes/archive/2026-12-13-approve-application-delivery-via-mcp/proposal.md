# Proposal

## Why

应用部署的非秘密配置、提交与运行回读已有 MCP 工具。接入仍需从 Admin 操作部署集成审批和 Portal 候选审批，持有相应权限的操作者无法通过同一套 MCP 流程完成发布。

## What Changes

- MCP 读取应用环境的待审批集成与当前候选，返回用于并发校验的标识和修订。
- 增加显式审批工具，复用 Core 的部署集成及应用声明审批。为审批使用独立 OAuth scope 和相应的实时 RBAC。
- 更新 SDK 与操作指南，说明从触发发布到核对批准的步骤。

## Capabilities

### New Capabilities

- `mcp-application-approval` 应用发布的审批可以通过受授权的 MCP 操作完成。

## Impact

涉及 Core OAuth、MCP 生命周期及部署与服务审批服务。已有 Admin 操作和秘密登记流程仍可独立使用。
