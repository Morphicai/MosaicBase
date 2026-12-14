# Spec Delta

## MODIFIED Requirements

### Requirement: 固定且最小的通用工具面
setup SHALL 保持 `deploy_get_setup_catalog`、`deploy_start_setup`、`deploy_get_setup`、`deploy_advance_setup`、`deploy_list_repository_connections`、`deploy_list_repository_namespaces`、`deploy_discover_repositories` 和 `deploy_bind_repository`。连接与托管仓库就绪后的管理 SHALL 只由 `deploy_get_repository_connection`、`deploy_manage_repository_connection` 和 `deploy_manage_repository` 提供。动作与 options SHALL 使用白名单 discriminated schema；不得增加 Provider 专用、建仓、push、PR 或任意方法转发工具。

#### Scenario: Provider 差异由目录表达

- **WHEN** Agent 比较 GitHub App 与 token 接入
- **THEN** 两者使用相同 start/get/advance 工具和状态字段，仅使用目录声明的 strategy、options 与 nextActions 差异

#### Scenario: 未声明动作被拒绝

- **WHEN** 调用方在 setup 或 manage 工具中提交未知 action、未知 option、任意 Admin API 路径或供应商方法名
- **THEN** 在业务或外部调用前返回稳定输入错误，不按字符串转发

### Requirement: 独立 bootstrap、bind 例外与实时授权
除 bind 外的 setup 写工具和连接级管理动作 SHALL 要求 bootstrap scope、同名业务权限和实时超管。bind 与托管仓库级管理动作（refresh、update、unbind、revoke-grant）额外 SHALL 允许 deploy write + 当前连接 operator + 显式 namespace 权限；该例外 SHALL NOT 开放 start/advance、连接级管理动作、operatorIds 修改或 Target 写。每次调用 SHALL 重载身份与权限。

#### Scenario: 普通部署写用户尝试初始化

- **WHEN** token 和用户只有 platform:deploy:write 而调用 start/advance、Target 写动作或连接级管理动作
- **THEN** 返回权限错误，且不创建流程、秘密、连接、Target 或远端资源

#### Scenario: operator 使用唯一 bind 例外
- **WHEN** 用户具有 deploy write、当前连接 operator 和所选 namespace 权限并调用 bind
- **THEN** 无需 bootstrap 即可恢复或创建该绑定，但不得修改 operatorIds、连接配置或 Target

#### Scenario: bind 例外不能扩展到其他 setup 写
- **WHEN** 同一 operator 随后调用 start/advance、Target finalize/probe/enable 或修改 operatorIds
- **THEN** 返回权限错误且不产生写入；只有 bootstrap + 当前超管可执行这些动作

#### Scenario: operator 使用仓库级例外

- **WHEN** 用户具有 deploy write、当前连接 operator 和所选 namespace 权限并调用 bind 或托管仓库级管理动作
- **THEN** 无需 bootstrap 即可恢复或创建该绑定，或完成对应的仓库级动作，但不得修改 operatorIds、连接配置或 Target

#### Scenario: 仓库级例外不能扩展到其他写

- **WHEN** 同一 operator 随后调用 start/advance、Target finalize/probe/enable、连接级管理动作或修改 operatorIds
- **THEN** 返回权限错误且不产生写入；只有 bootstrap + 当前超管可执行这些动作

#### Scenario: bootstrap 超管执行 bind

- **WHEN** 当前超管具有 bootstrap scope 和业务权限并绑定其可见连接的仓库
- **THEN** 在 namespace 与远端身份复核通过后恢复或创建绑定

#### Scenario: Consent 后权限被收回

- **WHEN** token 仍有效但用户被停用、不再是超级管理员、bootstrap 权限或 operator/namespace 权限已收回
- **THEN** 下一次相应写调用在读写前失败，既有回调票据或旧 operator 快照不能绕过复核

### Requirement: 可选 webhook 与禁止能力
webhook SHALL 是目录声明的可选能力，未配置、私网不可回调或 webhook 失败 SHALL NOT 阻塞手动仓库绑定、应用注册和部署。MCP SHALL NOT 提供秘密读取、凭据值输入、日志读取或任意 Admin/Provider/Driver 代理。连接、托管仓库和拉取授权的停用、恢复、重新授权、归档、解绑与撤销 SHALL 仅经 `deploy_manage_*` 的受治理路径完成。

#### Scenario: 无 webhook 的手动部署

- **WHEN** GitHub App 或其他连接选择 manual 模式
- **THEN** 连接仍可 READY 并供既有 deploy 工具手动部署，不建立 push-to-deploy，也不要求虚构 webhook 健康状态

#### Scenario: 调用破坏性或未开放工具

- **WHEN** Agent 请求读取秘密、输入凭据值、coolify_proxy 或未经 manage 工具声明的管理动作
- **THEN** 返回 `MCP_TOOL_NOT_FOUND` 或稳定输入错误，不转发到管理 API 或供应商

## ADDED Requirements

### Requirement: 读取仓库连接的安全状态
MCP SHALL 提供 `deploy_get_repository_connection`，对连接操作员或超级管理员返回连接的安全状态、授权 namespace、操作员、引用仓库数量，以及适用的 GitHub App 与安装标识。scope 要求与 `deploy_list_repository_connections` 相同。响应 SHALL NOT 包含凭据、秘密引用或环境值。

#### Scenario: 读取已就绪的连接

- **WHEN** 连接操作员或超级管理员读取一个 READY 连接
- **THEN** 得到状态、授权范围、操作员和引用仓库数量，不包含 token、secretRef 或私钥信息

#### Scenario: 读取范围外的连接

- **WHEN** 当前用户不是该连接的操作员或超级管理员
- **THEN** 按现有仓库权限规则拒绝，不返回连接详情

### Requirement: 通过 MCP 管理仓库连接
MCP SHALL 提供 `deploy_manage_repository_connection`，接受 `commandId`、`connectionId` 和白名单 `action`：`update`（namespace、操作员）、`probe`、`disable`、`enable`、`reauthorize`、`archive`。`reauthorize` SHALL 只适用于 token 连接，`archive` SHALL 只适用于 GitHub App 连接，其余连接返回稳定的不适用错误。操作 SHALL 复用与 Admin 相同的服务端事务、引用检查和审计规则；输入 SHALL NOT 接受凭据值。

#### Scenario: 相同命令安全重读

- **WHEN** 同一用户以相同 `commandId` 和相同参数重试管理操作，或响应丢失后重试
- **THEN** 返回同一结果，不重复远端写入；不同参数复用 `commandId` 返回 `SETUP_COMMAND_REUSED`

#### Scenario: 停用连接后拒绝新操作

- **WHEN** 对已就绪的连接执行 `disable`
- **THEN** 后续绑定、预览、注册、授权和部署按现有规则返回 `REPO_CONNECTION_DISABLED`，已运行的应用不受影响

#### Scenario: token 连接重新授权只经浏览器完成

- **WHEN** 对 token 连接执行 `reauthorize`
- **THEN** 返回一个限时浏览器步骤链接；登记完成前连接状态不变

#### Scenario: 不适用于该连接的动作

- **WHEN** 对 GitHub App 连接执行 `reauthorize`，或对 token 连接执行 `archive`
- **THEN** 返回稳定的不适用错误，连接不变；GitHub 安装失效时使用 `enable` 重新核验或重新接入

#### Scenario: GitHub 连接恢复时重新核验安装

- **WHEN** 对已撤销的 GitHub App 连接执行 `enable`
- **THEN** Core 重新核验原安装，通过后恢复为 READY；安装仍挂起或权限不足时返回 `GITHUB_APP_INSTALLATION_SCOPE_MISMATCH` 或 `GITHUB_APP_PERMISSIONS_INSUFFICIENT`，连接保持已撤销

#### Scenario: 归档仍被引用的 GitHub App 连接

- **WHEN** 对仍有仓库绑定、代码源或有效拉取授权的 GitHub App 连接执行 `archive`
- **THEN** 返回稳定冲突错误，连接及其引用保持不变

#### Scenario: 越权管理连接

- **WHEN** 当前用户缺少 bootstrap scope 或不是实时超级管理员
- **THEN** 返回权限错误，不改变连接或供应商资源

### Requirement: 通过 MCP 管理托管仓库与拉取授权
MCP SHALL 提供 `deploy_manage_repository`，接受 `commandId`、`repositoryId` 和白名单 `action`：`refresh`、`update`（描述）、`unbind`、`revoke-grant`（`targetId`）。scope 与 bind 例外一致：deploy write、当前连接 operator 和显式 namespace。操作 SHALL 复用与 Admin 相同的服务端事务、引用检查和审计规则。

#### Scenario: 解除绑定保留远端仓库

- **WHEN** 对没有应用引用和有效拉取授权的托管仓库执行 `unbind`
- **THEN** 仅移除 Mosaic 的绑定记录，远端仓库不变；存在引用时返回 `MANAGED_REPOSITORY_IN_USE`

#### Scenario: 撤销结果未确认

- **WHEN** `revoke-grant` 后供应商不能确认受管密钥已不存在
- **THEN** 授权记录保留，并显示为未确认

#### Scenario: 越权管理仓库

- **WHEN** 当前用户缺少 deploy write，或不在该仓库连接的操作员范围内且不是超级管理员
- **THEN** 按现有仓库权限规则拒绝，不改变仓库、授权或供应商资源

### Requirement: 用户步骤以可打开的链接交付
当 setup 或管理操作需要用户在浏览器完成授权时，MCP SHALL 在 `browserAction` 中返回一个可直接打开的限时 GET 链接及其过期时间，覆盖 GitHub App 创建、GitHub 安装和 token 登记。链接页面 SHALL 经 Admin 现有的登记页通道提供，并校验当前用户身份与 bootstrap 权限。MCP SHALL NOT 要求 Agent 代为构造或提交表单。

#### Scenario: GitHub App 创建只打开一个链接

- **WHEN** GitHub 流程在 App 创建前进入等待外部授权状态
- **THEN** `browserAction.url` 打开后由托管页面完成 GitHub Manifest 提交，Agent 不需要组装表单

#### Scenario: 链接过期

- **WHEN** 用户在链接过期后打开
- **THEN** 页面说明链接已过期并指向 `deploy_get_setup` 刷新，不推进流程

#### Scenario: 凭据不经过 MCP

- **WHEN** 用户在登记页提交 token
- **THEN** 值只进入秘密存储；MCP 的输入、输出和审计不含该值
