# deployment-onboarding-mcp Specification

## Purpose
为空实例和已有实例提供同一套受 OAuth 与实时权限治理的部署接入能力，使 Agent 能发现 Provider/Driver、完成可恢复的仓库连接与 Target setup，再复用既有应用部署生命周期，而不接触秘密或依赖 GitHub 专用流程。

## Requirements

### Requirement: 空实例版本化能力目录
MCP SHALL 提供 `deploy_get_setup_catalog`，在零连接、零 Target 时返回 `flowVersion`、`catalogRevision`、Repository Provider 和 Target Driver 目录。每项 SHALL 包含稳定 kind/key、displayName、认证策略、能力、严格 options schema、可用性及实例约束；生产目录 SHALL NOT 包含 fake。

#### Scenario: 空实例发现全部生产选择
- **WHEN** 未配置任何连接或 Target 的已授权 Agent 读取目录
- **THEN** 仍可获得 github、gitea、gitlab 及 coolify-api 的目录项，并可据 schema 选择路径，无需硬编码 GitHub

#### Scenario: 测试实现不进入生产目录
- **WHEN** 生产实例同时装配测试用 fake Driver
- **THEN** 目录仍只声明允许生产使用的 Driver，不以 Registry 中存在 fake 作为可接入能力

### Requirement: 目录和流程版本协商
`catalogRevision` SHALL 随目录、约束或 schema 语义变化而改变。仅创建新 flow 的 start SHALL 校验当前 revision；既有 start/advance 命令在实时授权和形状检查后 SHALL 先按 fingerprint 恢复。在途 advance SHALL 使用锁定的 flowVersion 和 descriptor/schema 快照，不得按新目录重释。

#### Scenario: 启动前目录已变化
- **WHEN** Agent 使用旧 catalogRevision 启动流程
- **THEN** 返回 `SETUP_CATALOG_STALE`，不创建连接、Target、秘密或外部资源，Agent 重读目录后再决定

#### Scenario: 新 Provider 或 Driver 加入目录
- **WHEN** 符合目录契约的新实现注册并改变 catalogRevision
- **THEN** 同一组 setup 工具即可发现并使用它，不需要增加 Provider/Driver 专用 MCP 工具

#### Scenario: start 响应恢复不被无关目录变化阻断
- **WHEN** start 已持久化后目录发生无关变化，原 actor 和 OAuth client 以相同 commandId、参数重试
- **THEN** 实时授权与形状检查后按 fingerprint 返回原 flow，不返回 SETUP_CATALOG_STALE，也不重复外部写入

#### Scenario: 在途 flow 跨 catalog 推进
- **WHEN** flow 启动后目录变化，而当前 Adapter 仍兼容其锁定的 flowVersion 和 schema 快照
- **THEN** advance 按锁定语义推进并记录原 catalogRevision，不要求以新 options 重启

#### Scenario: Adapter 无法解释锁定快照
- **WHEN** 当前 Adapter 不再兼容在途 flow 的 flowVersion 或 schema
- **THEN** flow 进入不可重试 FAILED/SETUP_ADAPTER_INCOMPATIBLE 终态，保留安全对账标识，只能经受治理 Admin 对账后关闭或另起流程

### Requirement: 支持目录与已配置状态分离
能力目录 SHALL 描述实例支持的接入选择，不得用空配置裁剪目录。`deploy_list_repository_connections` SHALL 返回当前可见连接的安全状态；既有 `deploy_list_targets` SHALL 继续返回实际 Target 状态，二者均不得被目录项替代。

#### Scenario: 支持但未配置
- **WHEN** 目录包含 gitlab 而实例尚无 GitLab 连接
- **THEN** 连接列表不包含虚构连接，Agent 能明确区分“可接入”和“已就绪”

#### Scenario: 配置后读取真实状态
- **WHEN** 连接已 READY、DISABLED 或 REVOKED，或 Target 已创建、停用、失联
- **THEN** 连接列表或 deploy_list_targets 分别返回实际标识、状态与最后检查时间，而不是目录中的理论能力

### Requirement: 固定且最小的通用工具面
setup SHALL 保持 `deploy_get_setup_catalog`、`deploy_start_setup`、`deploy_get_setup`、`deploy_advance_setup`、`deploy_list_repository_connections`、`deploy_list_repository_namespaces`、`deploy_discover_repositories` 和 `deploy_bind_repository`。连接与托管仓库就绪后的管理 SHALL 只由 `deploy_get_repository_connection`、`deploy_manage_repository_connection` 和 `deploy_manage_repository` 提供。动作与 options SHALL 使用白名单 discriminated schema；不得增加 Provider 专用、建仓、push、PR 或任意方法转发工具。

#### Scenario: Provider 差异由目录表达

- **WHEN** Agent 比较 GitHub App 与 token 接入
- **THEN** 两者使用相同 start/get/advance 工具和状态字段，仅使用目录声明的 strategy、options 与 nextActions 差异

#### Scenario: 未声明动作被拒绝

- **WHEN** 调用方在 setup 或 manage 工具中提交未知 action、未知 option、任意 Admin API 路径或供应商方法名
- **THEN** 在业务或外部调用前返回稳定输入错误，不按字符串转发

### Requirement: Provider 可声明不适用阶段
Provider descriptor SHALL 用固定阶段枚举声明 `skippedStages`，nextActions SHALL 与该策略一致。未来无秘密或无 namespace 的 Provider SHALL 跳过不适用阶段并返回空能力，SHALL NOT 伪造 secretRef、namespace 或哑 options。

#### Scenario: 无秘密 Provider 跳过登记
- **WHEN** 未来 descriptor 声明身份验证不需要秘密且跳过 CREDENTIAL_STORED
- **THEN** 目录和 nextActions 表达该路径，flow 不生成登记 URL 或虚假 secretRef，仍执行适用的身份与 scope 校验

#### Scenario: 无 namespace Provider 跳过 scope 选择
- **WHEN** 未来 Provider 不适用层级 namespace
- **THEN** 目录声明跳过相应阶段，发现和 flow 返回空 namespace 能力而不是哑 ID，八工具面保持不变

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

### Requirement: 通用持久化 repository onboarding 状态机
每个 repository flow SHALL 持久化 `STARTED`、`WAITING_EXTERNAL_AUTHORIZATION`、`CREDENTIAL_STORED`、`IDENTITY_VERIFIED`、`SCOPE_CONFIGURED`、`READY` 中的当前状态，并支持 `EXPIRED`、`REVOKED`、`DISABLED`、`FAILED`。状态 SHALL 带 revision、稳定 failureCode、允许动作和时间信息。

#### Scenario: token 接入沿通用状态推进
- **WHEN** Gitea 或 GitLab 完成受保护登记、身份/能力验证和 scope 配置
- **THEN** 同一 flow 依次呈现 CREDENTIAL_STORED、IDENTITY_VERIFIED、SCOPE_CONFIGURED、READY，不暴露 token

#### Scenario: 非法跃迁被拒绝
- **WHEN** 尚未登记秘密或验证身份就配置 scope/完成流程，或以旧 revision 推进
- **THEN** 返回稳定状态冲突，不产生部分可用连接，原 revision 保持可查询

### Requirement: GitHub 两段外部授权映射通用状态
GitHub SHALL 使用 `github-app-manifest` 策略，将 App 创建/兑换与 installation 验收映射为两段 WAITING_EXTERNAL_AUTHORIZATION；Gitea/GitLab SHALL 使用 `access-token` 登记。通用状态 SHALL NOT 暴露 creating/installing 等供应商私有状态机。

#### Scenario: 创建 App 不等于可安装或 READY
- **WHEN** GitHub App 已创建且秘密已保管但 installation 尚未完成
- **THEN** flow 仅显示已保管凭据及下一段安全授权动作，不创建 READY 连接

#### Scenario: 安装身份或权限不匹配
- **WHEN** installation 不属于目标 App/组织、已暂停或缺少所需权限
- **THEN** 返回通用稳定失败码并保持可恢复状态，不启用连接，不回显 Provider 响应

### Requirement: flowId 和 commandId 幂等恢复
启动、推进和绑定 SHALL 要求小写 UUID commandId 并保存非秘密 fingerprint。start/bind 以 actor + OAuth client + commandId 恢复，advance 另绑定 flowId；异参数复用 SHALL 返回 `SETUP_COMMAND_REUSED`。`deploy_get_setup` 的 commandId 查询 SHALL 限定当前 actor + OAuth client。

#### Scenario: 启动响应丢失后恢复
- **WHEN** flow 已持久化但 MCP 响应中断，客户端以相同 commandId 和参数重试
- **THEN** 返回原 flowId、revision 和当前状态，不重复创建外部 App、连接或 Target

#### Scenario: 相同推进命令并发
- **WHEN** 同一 flow 的相同 commandId 并发推进，或竞争 callback 与推进同时发生
- **THEN** 至多一个状态迁移和外部副作用生效，其他调用恢复同一 revision 或得到稳定冲突

#### Scenario: commandId 不可跨主体或 client 查询
- **WHEN** 其他 actor 或同一 actor 的另一 OAuth client 以该 commandId 调用 get_setup
- **THEN** 不返回原 flow 或安全元数据，也不能借此恢复、推进或绑定

#### Scenario: bind 异参数复用与并发
- **WHEN** 相同 actor/client/commandId 以不同 connectionId、remoteId 或 expectedNamespaceId 重试，或相同命令并发绑定
- **THEN** 前者返回 SETUP_COMMAND_REUSED，后者至多创建一个 `(instanceKey, remoteId)` 绑定并恢复同一结果

### Requirement: 过期、失败和权限收回状态
活跃 flow、登记票据和回调 SHALL 有明确有效期；失败 SHALL 区分可重试与不可重试。连接或 installation 被撤销、operator/namespace 越界或资源停用后 SHALL fail-closed。首版 MCP 的 REVOKED SHALL 为终态，只能指向既有受治理 Admin 恢复，不提供轮换或 reauthorize。

#### Scenario: 过期回调
- **WHEN** 已过期 flow 收到创建、安装或秘密登记回调
- **THEN** 返回 `SETUP_FLOW_EXPIRED`，不保存新秘密、不创建连接，并提供安全重新启动路径

#### Scenario: 远端权限或本地 operator 被收回
- **WHEN** token 被撤销、GitHub installation 被删除/暂停，或用户不再是指定 operator
- **THEN** 连接显示 REVOKED/相应不可用状态或对该用户不可见，后续调用不沿用旧身份、namespace 或能力缓存

#### Scenario: REVOKED 不能通过 MCP 换新凭据恢复
- **WHEN** 连接或 installation 已进入 REVOKED，调用方尝试 advance、enable、登记替换凭据或 reauthorize
- **THEN** MCP 稳定拒绝且不改变资源，仅返回既有受治理 Admin 恢复/对账的安全下一步，不创建新凭据 flow

### Requirement: 一次性受保护秘密登记
token 和 Target 凭据 SHALL 由浏览器直接提交到 Core 的短期一次性登记入口；GitHub App 私钥、client secret 和可选 webhook secret SHALL 由 Core 在 Manifest 兑换时直接保管。MCP 参数和结果 SHALL NOT 接受或返回秘密值，只能返回登记所需安全 URL、opaque secretRef 和状态。

#### Scenario: Agent 尝试经工具提交秘密
- **WHEN** 参数包含 token、privateKey、clientSecret、webhookSecret、credentialToken 或未声明的秘密字段
- **THEN** 严格 schema 在业务调用前拒绝，秘密不进入 MCP 结果、错误或审计

#### Scenario: 登记完成后查询
- **WHEN** 管理员在受保护浏览器入口提交有效秘密且 Core 存储成功
- **THEN** flow 进入 CREDENTIAL_STORED，MCP 仅获得 secretRef、状态和安全元数据，无法读取秘密明文

### Requirement: 秘密存储可替换且无读取面
onboarding SHALL 通过 Core 内部秘密登记/解析 SPI 使用当前 SecretsService，连接和 Target 只保存引用。SPI SHALL 支持未来替换秘密管理器而不改变 MCP 契约；不得为 setup 增加秘密回读、导出或任意写入工具。

#### Scenario: Provider 或 Driver 使用凭据
- **WHEN** 服务端需要验证 Provider 或 handshake Target
- **THEN** 仅受控 Core 调用按 secretRef 解析并注入对应适配器，Agent、MCP transport 和其他 Provider/Driver 得不到明文

### Requirement: 回调、票据和重放安全
创建、安装和登记 URL SHALL 使用高熵一次性状态/票据，仅存哈希并绑定 flow、动作、Provider/Driver、规范化实例、操作者和到期时间。回调 SHALL 校验精确回跳、重定向与来源约束，一次性 code 只在 Core 服务端兑换；相同合法重放 SHALL 只恢复原结果。

#### Scenario: 跨流程或跨实例回调
- **WHEN** state、installation、code 或登记票据被用于另一 flow、App、Provider 实例或动作
- **THEN** 返回稳定拒绝，不读取/覆盖秘密，不创建或启用资源，也不开放重定向到未登记 origin

#### Scenario: 回调重放或并发
- **WHEN** 同一创建/安装/登记回调被重放或并发提交
- **THEN** 不重复写入秘密版本、连接或 Target；仅相同已确认结果可幂等恢复，不同参数返回稳定冲突

### Requirement: Admin 可恢复和管理 GitHub App 连接

Admin SHALL 从受信部署配置推导 GitHub App 创建回调、安装回调及可选 webhook 地址，并在仓库界面提供续办和连接管理。只有既有仓库引导管理员可执行改变连接或流程的操作。普通列表 SHALL 只返回非敏感状态和维护信息。

#### Scenario: 配置生成回调地址
- **WHEN** 管理员在 Admin 发起 GitHub App 创建
- **THEN** 表单无需填写 Core 公网 API 地址，Core 使用与 MCP 相同的配置生成回调并在配置无效时明确报错

#### Scenario: 等待回调时重新打开或取消流程
- **WHEN** 创建或安装回传未抵达且流程尚未完成
- **THEN** 管理员可按状态重新打开创建或安装入口，或取消未完成的流程；晚到的回调不能推进已取消流程，已验证安装和凭据不被取消操作删除

#### Scenario: 已安装连接可查看和停用
- **WHEN** 管理员查看已安装的 GitHub App
- **THEN** Admin 展示组织、App 和安装标识、连接状态、关联仓库及 GitHub 管理入口，并明确停用与恢复只影响 Mosaic 连接，GitHub 卸载在供应商页面操作

### Requirement: Repository onboarding SPI 与共享契约对齐
onboarding 描述和策略 SHALL 复用共享 RepositoryProvider contract、kind、factory 与 Core Registry，不另建平行仓库 API。Provider 专属 start/verify/scope options SHALL 由同一事实源生成严格 discriminated schema，未知字段 SHALL 被拒绝，不得使用任意 config bag。

#### Scenario: 共享操作仍走原契约
- **WHEN** 已完成连接读取仓库、分支、提交、声明或 Deploy Key
- **THEN** 继续通过共享 RepositoryProvider 与现有领域服务执行，onboarding SPI 不复制这些实现

#### Scenario: 策略与 Provider 不匹配
- **WHEN** GitHub 使用 access-token，或 Gitea/GitLab 使用 github-app-manifest，或 options 混入另一 Provider 字段
- **THEN** 返回 SETUP_CAPABILITY_UNSUPPORTED 或 SETUP_INPUT_INVALID，不调用远端

### Requirement: 实例、TLS 与 SSRF 约束
每个连接 SHALL 以稳定 instanceId、provider kind、规范化 baseUrl 和远端身份共同识别。baseUrl SHALL 禁止 userinfo、query、fragment 和重定向；生产默认要求有效 HTTPS。私网、loopback、HTTP 和非标准端口 SHALL 受显式实例策略限制，不得关闭 TLS 验证或借 DNS 重绑定绕过。

#### Scenario: 自托管实例安全接入
- **WHEN** Gitea/GitLab 使用受允许的自托管 baseUrl
- **THEN** Core 校验规范路径、DNS/每次连接地址、TLS 和网络策略，目录只公开安全约束代码，不泄露内部网络细节

#### Scenario: 同 Provider 多实例不混淆
- **WHEN** 两个 GitLab 实例存在相同远端 namespace/repository ID
- **THEN** instanceId 与远端身份共同隔离绑定、回调和权限，不得跨实例复用连接或秘密

### Requirement: 既有连接和绑定的身份迁移
存量 RepositoryConnection/ManagedRepository SHALL 经独立迁移补齐实例身份、namespace kind/path/parent/depth 元数据与唯一约束。回填 SHALL reverify 当前远端身份和绑定；冲突 SHALL 进入受治理对账，不得按名称猜测或增加运行时 legacy 分支。

#### Scenario: 存量连接和绑定完成回填
- **WHEN** 支持数据库中的既有连接和绑定通过当前凭据 reverify installation/account、namespace 与 remote ID
- **THEN** 迁移保存稳定 instanceKey 和扩展 namespace 元数据，并建立连接实例及 `(instanceKey, remoteId)` 唯一约束，原绑定继续可用

#### Scenario: 存量身份无法证实或发生冲突
- **WHEN** 两个连接回填为同一实例身份，或绑定无法确认远端身份/namespace
- **THEN** 迁移不静默合并或认领，记录明确失败和 Admin 对账路径，运行时没有缺字段兼容查询

### Requirement: Provider 版本和权限能力协商
连接 READY 前 SHALL 复核 Provider 实例、远端身份、API/Provider 版本及每个显式 namespace 的可访问性，确认能在选定范围读发现并绑定。安全连接快照 SHALL NOT 声称凭据拥有任何仓库的写权限；目录 MAY 声明 Provider 支持只读 Deploy Key 机制。READY/complete/bind SHALL NOT 创建 Deploy Key、执行探测写、自动授权或部署。GitHub App 保持固定 Manifest 权限和版本校验。

#### Scenario: 可认证但不能访问选定 namespace
- **WHEN** token 可读取用户身份，但在任一所选 namespace 无法使用对应 kind 的读发现，或身份、版本及显式范围复核不一致
- **THEN** flow 不到 READY，返回稳定错误

#### Scenario: 可读凭据完成接入
- **WHEN** Gitea/GitLab 凭据能在已经核实的显式 namespace 读取发现并绑定
- **THEN** flow 可到 READY，不写任何供应商资源；仅当调用方经过既有授权并明确调用仓库×Target grant，才尝试创建只读 Deploy Key

#### Scenario: 后续版本或能力变化
- **WHEN** 已配置实例升级后不再满足快照中的必需能力
- **THEN** 下一次 probe 或使用按当前协商结果降级/拒绝，不因旧 READY 继续执行不兼容操作

### Requirement: 通用层级 namespace 与授权
namespace SHALL 使用稳定远端 ID、instanceId、kind、path、parentId 和 depth 表达显式层级。kind SHALL 可扩展且层级/授权语义稳定；父级授权 SHALL NOT 隐式扩大到未选子级。操作 SHALL 同时校验 operator、显式 namespace 和远端当前权限。

#### Scenario: 三类层级映射
- **WHEN** Agent 发现三类 Provider 的 namespace
- **THEN** 返回统一字段并保留 user/organization/group/subgroup 类型与父子关系，不要求 Agent 拼接供应商私有路径作为身份

#### Scenario: 防止自我提升和 namespace 漂移
- **WHEN** 调用方借 operatorIds、parent path 或移动后的仓库扩大自身权限，或选择未显式授权的子 group/org
- **THEN** 服务端拒绝，且 setup 不修改角色、超管状态、应用环境权限或其他连接授权

#### Scenario: 新增 namespace kind 不改变授权语义
- **WHEN** 未来 Provider 声明新的稳定 kind 和 parent/depth
- **THEN** 目录可表达该 kind，发现保留层级且仍要求显式授权；未实现对应操作的 kind 不得按 group 或路径猜测执行

### Requirement: GitLab 全操作按 namespace kind 分派
GitLab discover/bind 及后续分支、提交和 manifest 读取 SHALL 使用持久化 namespace kind 校验与分派。user SHALL 使用用户语义，group/subgroup SHALL 使用组语义；任何 user 操作 SHALL NOT 走 group API。

#### Scenario: user 仓库发现和绑定
- **WHEN** Agent 选择 GitLab user namespace 并发现、绑定仓库
- **THEN** 适配器使用 user 合法端点和 remote ID 校验，不以 `/groups` 解析 user，返回统一 namespace 元数据

#### Scenario: user 仓库分支、提交和 manifest 读取
- **WHEN** 已绑定 user 仓库被用于分支、提交或指定 SHA 的 manifest 读取
- **THEN** 每次以 project 身份和持久化 user namespace 复核授权，不经过 group API，也不因同名 group 改变范围

#### Scenario: group/subgroup 保持显式范围
- **WHEN** 已绑定 group/subgroup 仓库执行相同读取
- **THEN** 适配器按对应 kind 校验 full_path、parent 和当前权限，父 group 不隐式包含未选 subgroup

### Requirement: 远端仓库发现、绑定与分页
namespace 和 repository 发现 SHALL 有界分页并只返回当前身份可访问且在显式 scope 内的条目。绑定 SHALL 要求 commandId、connectionId、remoteId 和 expectedNamespaceId，重新读取远端身份；同实例同远端 SHALL 恢复同一绑定，不得按名称或路径认领。

#### Scenario: 分页和越界条目
- **WHEN** 远端返回下一页或混入共享、隐式子级及越界仓库
- **THEN** 返回有界 nextPage 并过滤越界项，不跟随远端提供的任意 URL，也不泄露其元数据

#### Scenario: 绑定前身份变化
- **WHEN** 发现后仓库移到其他 namespace、远端 ID 失效或实例身份改变
- **THEN** 绑定稳定失败，不创建来源、授权或应用，也不以同名仓库替代

#### Scenario: 绑定响应丢失后恢复
- **WHEN** 绑定已提交或已创建但 MCP 响应丢失，客户端以相同 actor/client/commandId 和 fingerprint 重试
- **THEN** 通过命令 receipt 与已证实 `(instanceKey, remoteId)` 对账返回原绑定，不自动重放不确定写入或创建重复绑定

### Requirement: Driver 中立的 Target 目录和 setup
Target 目录 SHALL 从 Deploy Driver 描述生成，包含 driverKey、displayName、认证策略、严格 options schema、握手/能力和约束。首版生产 adapter SHALL 为 coolify-api；SPI 和 MCP 工具 SHALL NOT 暴露 Coolify 专属类型或成为 Coolify API 代理。

#### Scenario: 空 Target 时发现生产 Driver
- **WHEN** 实例尚未创建 Target
- **THEN** Agent 仍能发现 coolify-api 的认证、能力、options 和约束，并能区分该目录项与实际 Target 列表为空

#### Scenario: 未来新增 Driver
- **WHEN** 另一 Driver 通过既有一致性门禁并登记生产描述
- **THEN** 它出现在新 catalogRevision 中并复用相同 setup 工具，无需复制 Target MCP 工具集

### Requirement: 使用 secretRef 创建、探测和启用 Target
Target 动作顺序 SHALL 固定为 verify/configure/finalize/probe/enable。finalize 只创建 flow-owned 未启用 Target；新鲜 probe 成功后才允许 enable，enable 成功才 READY。首版 MCP SHALL NOT 收养或 probe/enable 既有 Admin Target。

#### Scenario: 凭据有效且握手成功
- **WHEN** 管理员完成一次性 Target 凭据登记并推进创建
- **THEN** Core 使用 secretRef 完成握手；finalize 返回 flow-owned targetId 和未启用状态，既有 deploy_list_targets 可查但尚非 READY

#### Scenario: 新鲜 probe 和 enable 后才 READY
- **WHEN** finalize 后 probe 新鲜成功且 enable 成功
- **THEN** Target 才进入 READY/active 并返回安全能力快照；probe 缺失、过期或 enable 失败均不得 READY

#### Scenario: 既有 Admin Target 不被收养
- **WHEN** 调用方在 setup 中传入并非该 flow finalize 创建的 targetId，或请求 probe/enable 既有 Admin Target
- **THEN** 稳定拒绝且不改变 Target；首版仅管理 setup 创建且 flow-owned 的 Target

#### Scenario: 握手失败、失联或重复推进
- **WHEN** 凭据无效、目标不可达，或 finalize/probe/enable 的同一 commandId 在响应丢失后恢复
- **THEN** 分别返回稳定失败/未确认状态或原阶段结果；不启用半成品、不重复创建 Target、不把 probe 接受写成健康部署

### Requirement: 外部代码工具与 Mosaic 交付组合
代码开发、建仓、push 和 PR SHALL 由 GitHub/Gitea/GitLab MCP 等外部工具完成。Mosaic 发现、绑定和仓库列表 SHALL 返回安全 handoff 引用，包括 provider、instanceId、namespacePath、repositoryPath、defaultBranch 及适用 ID；SHALL NOT 返回凭据或秘密引用。

#### Scenario: 外部工具接收安全 handoff
- **WHEN** Agent 发现或绑定仓库并准备交给外部代码工具
- **THEN** Mosaic 返回稳定 provider/instance/namespace/repository/defaultBranch 引用，外部工具自行认证并执行代码操作，Mosaic 不返回 token、secretRef 或凭据化 URL

#### Scenario: 请求 Mosaic 执行代码写入
- **WHEN** 调用方请求 Provider 专用建仓、代码开发、push 或 PR 工具
- **THEN** 返回 MCP_TOOL_NOT_FOUND，不把请求加入 start/advance/bind，也不转发任意 action/config

### Requirement: 首次交付与 push 后重复部署组合
空实例 SHALL 能组合 setup 与既有 preview/register/grant/deploy/status 完成适用的首次部署。外部 push 后的新 digest 重复部署 SHALL 依赖独立 `complete-application-delivery-mcp` 同步应用快照；本 change SHALL NOT 宣称单独完成全部应用交付。

#### Scenario: 空目录到首次部署状态
- **WHEN** Agent 从空目录发现 Provider/Driver，完成 setup 和 bind，再调用既有 preview/register/grant/deploy/status
- **THEN** 各工具保持原权限和 DTO，setup 只提供 READY 连接、flow-owned active Target 和绑定，不自动注册、授权、部署或审批

#### Scenario: 外部 push 后使用新 digest 重复部署
- **WHEN** 外部代码工具已 push 新提交，且后续 complete-application-delivery-mcp 已同步并返回新的当前 manifestDigest
- **THEN** 既有 deploy_trigger_deployment 以新 digest 创建独立尝试，deploy_get_deployment/deploy_get_application_status 区分新旧状态，setup 工具不参与同步或部署

#### Scenario: 后续交付能力尚未实现
- **WHEN** 当前只有本 change 和既有 14 工具，应用仍持旧 manifest 快照或存在同名应用/必需配置缺口
- **THEN** 文档和结果明确保留 APP_NAME_TAKEN、旧 digest 拒绝及配置缺口，不声称 push 后完整交付已具备

### Requirement: 本地与远端限流和恢复预算
setup start/advance、bind、登记/回调、namespace/repository discovery 和 Target probe SHALL 按适用 actor、OAuth client、flow 及远端实例实施有界限流、并发和分页预算。bind SHALL 同时受 actor/client/instance 预算。限流 SHALL 返回安全 retryAfter；换 commandId/flowId SHALL NOT 绕限。

#### Scenario: Provider 返回 rate limit
- **WHEN** GitHub/Gitea/GitLab 或 Target 返回 429/配额信号
- **THEN** MCP 返回 `SETUP_RATE_LIMITED` 或既有 RATE_LIMITED、retryable 和有界 retryAfter，不回显原始响应头/正文，也不立即自动重试

#### Scenario: 发现或回调滥用
- **WHEN** 同一 actor/client 反复发现、提交无效票据或并发 probe 超过预算
- **THEN** 在远端调用前拒绝超额请求并审计，既有流程与其他实例仍可按独立预算工作

#### Scenario: bind 更换命令仍受同一预算
- **WHEN** 同一 actor、OAuth client 或 Provider instance 的 bind 超过预算，调用方更换 commandId 或连接显示名
- **THEN** 在远端调用前返回 SETUP_RATE_LIMITED 和有界 retryAfter，不重复绑定或绕过任一适用桶

### Requirement: 稳定错误与不确定结果恢复
setup 参数、权限、状态、能力、限流、远端不可用和内部异常 SHALL 使用稳定 failureCode、retryable、flowId/revision/state 及白名单 details。响应丢失或超时 SHALL 保留可查询的未确认状态，SHALL NOT 自动重放非幂等外部写入或泄露上游正文。

#### Scenario: 外部写入结果未知
- **WHEN** App 创建、安装验收、绑定或 Target 创建可能已生效但响应丢失
- **THEN** flow 保留 OUTCOME_UNCONFIRMED 类稳定状态和恢复标识，后续以已证实远端身份对账，不按同名资源认领或盲目重放

#### Scenario: 未预期异常
- **WHEN** 存储、适配器或传输发生未分类异常
- **THEN** 返回 MCP_INTERNAL_ERROR 和 requestId，敏感异常仅进入受控服务端日志，既有资源不被误报 READY

### Requirement: setup 审计白名单
每次 setup 调用及外部回调 SHALL 记录身份、client/grant、requestId、tool/action、flowId/commandId/revision、资源/Provider/Driver/instance 标识、状态迁移、结果和 failureCode。参数正文、baseUrl、callback code/state/ticket、秘密值、secretRef 和上游响应 SHALL NOT 进入 MCP 审计。

#### Scenario: 成功、拒绝与回调可串联
- **WHEN** 启动、登记、验证、scope 配置、绑定、Target probe/enable 成功或被限流/撤权/拒绝
- **THEN** OperationLog 可用 requestId 和受限标识串联完整链路，且只保存白名单元数据

#### Scenario: 审计写入失败
- **WHEN** 业务结果已确认但审计写入失败
- **THEN** 按既有告警降级，不回滚或重放外部副作用；审计内容仍不得扩展为完整参数或结果

### Requirement: 可选 webhook 与禁止能力
webhook SHALL 是目录声明的可选能力，未配置、私网不可回调或 webhook 失败 SHALL NOT 阻塞手动仓库绑定、应用注册和部署。MCP SHALL NOT 提供秘密读取、凭据值输入、日志读取或任意 Admin/Provider/Driver 代理。连接、托管仓库和拉取授权的停用、恢复、重新授权、归档、解绑与撤销 SHALL 仅经 `deploy_manage_*` 的受治理路径完成。

#### Scenario: 无 webhook 的手动部署

- **WHEN** GitHub App 或其他连接选择 manual 模式
- **THEN** 连接仍可 READY 并供既有 deploy 工具手动部署，不建立 push-to-deploy，也不要求虚构 webhook 健康状态

#### Scenario: 调用破坏性或未开放工具

- **WHEN** Agent 请求读取秘密、输入凭据值、coolify_proxy 或未经 manage 工具声明的管理动作
- **THEN** 返回 `MCP_TOOL_NOT_FOUND` 或稳定输入错误，不转发到管理 API 或供应商

### Requirement: 本地契约与真实外部验收分离
本地完成 SHALL 覆盖三 Provider、Target catalog、迁移、状态机、OAuth/MCP、秘密 canary、回调/重放、并发、限流和撤权的实际测试结果。真实 GitHub/Gitea/GitLab/Coolify SHALL 分别验收；fake、历史记录和宣传页/博客结果 SHALL NOT 替代本轮证据。

#### Scenario: 本地代码闭环
- **WHEN** 实现、定向测试、生产源码类型检查、生产构建和适用文档/OpenSpec 检查通过
- **THEN** 只声明本地契约闭环，并明确未执行的真实外部场景

#### Scenario: 后续真实验收
- **WHEN** 同一候选在隔离 fixture 上接入真实三 Provider 和 Coolify
- **THEN** 分别记录版本、流程恢复、权限拒绝、实际部署与清理结果；不创建宣传页或博客，不重置既有体验站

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
