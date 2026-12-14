# Proposal

## Why

Morphix dev 已验证 GitHub 私有仓、Coolify 部署和匿名 Portal 访问。部署声明变化后，Agent 还需要借助 Admin 同步才能发布原应用，也缺少应用环境配置和密钥登记入口。下一轮需要以真实业务验证重复发布和失败后的恢复。

## What Changes

- 沿用已授权的 GitHub App、绑定仓库、分支和 Coolify Target。加入 `deploy_sync_application`，将已确认提交的 `mosaic.app.yaml` 同步到原 `appId`。
- 增加应用环境非秘密配置的授权读取和按键更新，以及按应用、环境、键名发起的一次性秘密登记。
- 在既有发布触发、查询及应用状态中关联预期提交、实际构建与当前运行版本。通过原 `commandId` 恢复请求结果，验证失败后修复重发。
- 纳入应用状态的 Portal 路由只读回读。管理员继续通过 Admin 执行审批，最终用原 Portal 地址和一项业务操作验证交付。
- 用隔离业务应用先完成 Admin 同步加 MCP 部署的基线，再验收 Agent 路径。Coolify 凭据轮换、其他 Provider 真机验收、原生 GitHub App 拉取、push 自动部署、审批自动化和供应商原生回滚分别推进。

## Capabilities

### New Capabilities

### Modified Capabilities

- `application-lifecycle-mcp`。扩展已注册应用同步、环境配置、一次性秘密登记、发布版本核对和 Portal 路由状态读取。

## Impact

影响 Core 的部署和 MCP 生命周期适配、OAuth scope 和工具注册、受保护登记、供应商投影和应用发现读取，及 Admin 的表单代理与文档示例。复用 `add-repository-provider-onboarding-mcp` 工作树中的仓库与 Target 接入实现，原变更的组 9 验收独立记录。当前工作树包含该依赖的已审阅未提交改动，实施按同一工作树单写入者交接。
