# Spec Delta

## MODIFIED Requirements

### Requirement: 部署结果和错误的秘密脱敏
既有十四个部署生命周期工具 SHALL 使用字段白名单 DTO。其响应与错误 SHALL NOT 返回原始 YAML、环境默认值或覆盖值、credentialRef、driverConfig、私钥、token、秘密引用值、完整供应商响应或失败日志正文。安全 handoff 仅可含 provider、instanceId、namespacePath、repositoryPath、defaultBranch 和适用 ID；安全 URL SHALL 在主机白名单校验后删除 query 和 fragment。只有独立 setup 登记回执可返回 opaque secretRef，任何路径均 SHALL NOT 返回秘密值。

#### Scenario: 目标和应用列表安全投影
- **WHEN** 客户端列出目标、应用或预览声明
- **THEN** 仅返回识别、能力、状态和安全声明摘要；环境条目仅含键、kind 和 required，不返回值、秘密引用或 setup 登记回执

#### Scenario: 部署失败
- **WHEN** 部署存在失败摘要或供应商返回含敏感数据的错误
- **THEN** MCP 仅返回稳定失败代码、阶段和安全排错链接，不回显日志尾部、上游响应体或异常堆栈

#### Scenario: setup 回执不改变生命周期 DTO 边界
- **WHEN** 独立 setup 工具完成一次性秘密登记
- **THEN** 只有该回执可含白名单 secretRef 和状态；既有仓库、Target、应用、授权、部署及运行控制工具仍不得返回 credentialRef/secretRef

#### Scenario: 仓库 handoff 不变成凭据传递
- **WHEN** 既有仓库列表向外部 GitHub/Gitea/GitLab MCP 提供代码操作引用
- **THEN** 仅返回白名单 provider/instance/namespace/repository/defaultBranch 和 ID，不返回 token、secretRef、凭据化 clone URL 或环境值

### Requirement: 首版不提供破坏性或任意代理能力
既有部署生命周期 MCP SHALL NOT 注册删除、解绑、撤销、凭据轮换、reauthorize、集成审批、秘密写入、日志读取和任意 Coolify 方法工具，也 SHALL NOT 因调用部署工具建立 push-to-deploy。连接与 Target 创建、probe、enable SHALL 只通过独立 setup 的受治理路径提供；本 change 不增加建仓/push/PR、deploy_sync_application 或应用配置工具。

#### Scenario: 调用未开放能力
- **WHEN** 客户端尝试未注册的删除、审批、轮换、读取秘密或任意供应商代理工具
- **THEN** 返回 `MCP_TOOL_NOT_FOUND`，不转发到管理 API、Provider 或 Coolify

#### Scenario: 新 setup 能力保留既有生命周期
- **WHEN** 独立 setup 工具创建 READY 连接或 active Target
- **THEN** 既有 14 个 deploy 工具的名称、输入、权限、授权、异步部署和运行控制语义保持可用，setup 不批准集成、不触发部署、不修改服务目录 grants

## ADDED Requirements

### Requirement: 只读 Deploy Key 的交付授权按仓库与 Target 验证
既有 deploy_grant_repository_target SHALL 在当前业务权限、显式仓库范围和 Target 边界校验后，通过 RepositoryGrantsService 生成、登记并读回严格匹配的只读 Deploy Key。registered SHALL 可用于首次部署；verified SHALL 只在对应 Target 成功构建验证后产生。供应商拒绝写入 SHALL 返回稳定错误并保留不可用 grant 状态；输出 SHALL 遵循既有秘密白名单。

#### Scenario: 只读凭据可接入但不能登记交付 Key
- **WHEN** READY 连接能够读取、发现或绑定仓库，但供应商拒绝某个仓库×Target 的显式 grant 写入
- **THEN** 返回稳定失败码，该 grant 不能用于部署；成功读取、列键或其他仓库的成功不产生写权限或跨仓库授权

### Requirement: setup 组合不掩盖既有完整交付缺口
当前 change SHALL 明确同名注册、manifest 同步和必需环境/秘密配置仍是后续完整交付工作。`complete-application-delivery-mcp` SHALL 作为真实宣传页前置依赖；本 change SHALL NOT 以新增 setup action 或任意配置代理绕过这些缺口。

#### Scenario: 同名应用仍按既有注册语义拒绝
- **WHEN** 外部代码工具已建仓且 setup/bind 已完成，但 registerFromRepository 遇到同名应用
- **THEN** 既有 deploy_register_application 仍返回 APP_NAME_TAKEN，setup 不收养、重命名或修改既有应用

#### Scenario: 新 digest 需要后续同步工具
- **WHEN** 外部 push 产生新 manifestDigest，而当前应用仍持旧快照且 syncManifest 尚未暴露 MCP
- **THEN** 既有部署仍拒绝不匹配 digest；只有后续 deploy_sync_application 同步后才能重复部署，本 change 不宣称已提供该工具

#### Scenario: 必需配置不由 setup 代管
- **WHEN** manifest 需要非秘密环境值或 app/env/key 秘密而现有 MCP 无完整配置路径
- **THEN** 不伪造 READY 配置或经 MCP 传秘密，后续 change 最小补非秘密配置和一次性秘密登记后才宣传完整交付
