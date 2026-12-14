# Spec Delta

## MODIFIED Requirements

### Requirement: Scopes 与实时业务授权
每个工具 SHALL 声明 requiredScope 或 requiredAnyScopes。tools/list SHALL 按 token scopes 过滤，tools/call SHALL 再按目标模型、部署资源或 setup 资源强制精确 scope，并实时加载用户角色和权限后调用公共服务执行模型、内置业务、部署或 onboarding 授权。

#### Scenario: 用户有权限但 token 无 scope
- **WHEN** 用户拥有写权限但 token 未获得 `platform:content:write`
- **THEN** 自定义写工具不显示，通用写调用对博客返回含 `INSUFFICIENT_SCOPE` 和 `httpStatus=403` 的 MCP 权限错误且不修改数据

#### Scenario: token 有 scope 但无模型 grant
- **WHEN** token 包含所需 scope 但用户对目标 explicit 模型无对应 grant
- **THEN** 返回含 `CONTENT_ACCESS_DENIED` 和 `httpStatus=403` 的 MCP 权限错误，且不读写目标模型数据

#### Scenario: 两层授权均通过
- **WHEN** token 有所需 scope 且用户有目标模型、内置业务、部署或 setup 资源权限
- **THEN** 通过公共服务执行操作并返回结果

#### Scenario: 权限在授权后变化
- **WHEN** 用户角色、模型 grant、内置业务权限、仓库 operator/namespace、应用环境权限、超级管理员状态或 bootstrap 权限在 token 签发后被收回
- **THEN** 下一次 tools/call 使用最新权限并拒绝原操作，不复用授权时权限快照或旧 READY 状态

#### Scenario: 管理授权边界不扩大
- **WHEN** token 请求 `platform:content-model:grant`、`platform:content:publish` 或其他未允许 scope，或仅持有某一域的 scopes
- **THEN** 未允许 scope 被拒绝；四个内容 scopes、两个站点 scopes、两个部署生命周期 scopes 和一个 bootstrap scope 不隐式获得未允许能力或彼此的资源权限

#### Scenario: 空实例 setup 工具按授权发现
- **WHEN** token 含 platform:deploy:bootstrap，或含 platform:deploy:read 并读取共享目录，或含 platform:deploy:write
- **THEN** 只返回各 scope 允许的 setup 工具；bootstrap 可发现完整 setup 写路径，deploy read 可读取目录和实际资源状态，deploy write 额外只能发现 bind，三者均不显示其他域工具

#### Scenario: 直接调用绕过工具隐藏
- **WHEN** 客户端手工调用未在 tools/list 展示的 setup 写工具
- **THEN** 仍返回 INSUFFICIENT_SCOPE 或 SETUP_ACCESS_DENIED，不执行 flow、秘密、Provider、Target 或权限写入

#### Scenario: deploy write operator 只能使用 bind 例外
- **WHEN** token 和用户均有 deploy write，且用户是当前连接 operator 并具有显式 namespace 权限
- **THEN** bind 可在远端身份复核后执行；start/advance、operatorIds 修改和 Target 写仍返回 SETUP_ACCESS_DENIED

#### Scenario: bind 权限不满足任一边界
- **WHEN** 只有 deploy write scope/业务权限但不是当前连接 operator，或 operator 选择越权 namespace
- **THEN** bind 在远端写入前拒绝，旧 operator 或 READY 快照不能绕过实时检查
