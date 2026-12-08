# Spec Delta

## ADDED Requirements

### Requirement: 内置 Content Provider 发现
MCP SHALL 通过通用模型列表和详情暴露内置分类、博客文章与站点配置。每个内置模型 SHALL 提供稳定 modelKey、source、能力、native inputSchema、revision 与 actions，调用方 SHALL NOT 自报 source 选择执行路径。

#### Scenario: Agent 发现内置模型
- **WHEN** Agent 使用通用 `cms_list_models`
- **THEN** 结果按授权包含 `builtin.blog.category`、`builtin.blog.article` 或 `builtin.site.config`，现有自定义模型保持原形状

#### Scenario: Agent 获取模型操作提示
- **WHEN** Agent 使用通用 `cms_get_model` 读取内置模型
- **THEN** 返回该模型的能力、create/update/list schema、revision 规则与 action schema，不要求 Agent 猜测内置 API

#### Scenario: 内置模型定义被保护
- **WHEN** Agent 尝试通过通用建模工具创建、替换、激活或停用内置 modelKey
- **THEN** 返回稳定能力错误，不修改内置结构或自定义模型

### Requirement: 通用内置分类与内容读取
通用 `cms_list_records` 和 `cms_get_record` SHALL 按 Registry 分派到内置分类、文章或站点配置服务，不创建平行管理 API，也不把内置内容保存为自定义模型记录。

#### Scenario: Agent 通过通用工具发现分类
- **WHEN** Agent 读取 `builtin.blog.category`
- **THEN** 返回分类 ID、层级、code、名称/translations 和排序信息，可用于后续文章 categoryId

#### Scenario: Agent 通过通用工具读取内置文章
- **WHEN** Agent 使用通用 state、locale、limit/cursor 或文章 ID 读取 `builtin.blog.article`
- **THEN** 适配器映射现有文章过滤与分页并返回稳定记录 envelope，cursor 不可跨模型或过滤条件复用

#### Scenario: Agent 读取站点配置 singleton
- **WHEN** Agent 使用 `_singleton` 读取 `builtin.site.config`
- **THEN** 返回完整多语言 copy、SEO、语言策略及当前管理 revisions，不返回秘密或内部连接信息

### Requirement: 通用内置内容写入
通用 `cms_create_record`、`cms_update_record` 和 `cms_delete_record` SHALL 按模型描述接受 native input 并复用现有业务校验。自定义 `values` 分支 SHALL 保持原必填项和行为。

#### Scenario: Agent 创建内置博客草稿
- **WHEN** Agent 对 `builtin.blog.article` 提交 commandId、标题、HTML 正文、分类、语言和可选 slug/SEO/translationGroup
- **THEN** 通过现有文章服务创建首个草稿版本并返回文章 ID、versionId 与 editRevision

#### Scenario: Agent 创建关联译文
- **WHEN** Agent 使用相同 translationGroup 分别创建已启用的不同语言文章
- **THEN** 每种语言拥有独立版本和发布状态，同语言 slug 或译文冲突被拒绝

#### Scenario: Agent 修订内置文章
- **WHEN** Agent 使用文章 ID、当前 expectedRevision 和新 commandId 调用通用更新
- **THEN** 创建新的当前版本；过期 revision 不覆盖他人的更新

#### Scenario: Agent 归档内置文章
- **WHEN** Agent 使用当前 expectedRevision 和 commandId 对内置文章调用通用删除
- **THEN** 执行现有文章归档而非自定义记录归档或永久删除

#### Scenario: Agent 更新站点配置
- **WHEN** Agent 对 `builtin.site.config` 提交完整配置和当前 revisions
- **THEN** 复用现有站点服务保存并返回新 revisions；语言影响需要确认时必须提供有效证明

#### Scenario: 不支持的内置能力
- **WHEN** Agent 创建只读分类、创建站点 singleton 或对 singleton 设置显隐/归档
- **THEN** 返回 `CONTENT_CAPABILITY_UNSUPPORTED` 且不修改数据

### Requirement: 通用记录动作
`cms_execute_record_action` SHALL 仅执行目标模型描述中声明的动作及其 inputSchema，SHALL NOT 把任意 action 名称转发给业务服务。

#### Scenario: Agent 发布内置博客
- **WHEN** Agent 对文章执行 `publish` 并提供 commandId、当前 versionId 和 expectedRevision
- **THEN** 通过现有发布检查更新公开版本，版本或 revision 过期时不发布

#### Scenario: Agent 预览站点语言影响
- **WHEN** Agent 对站点 singleton 执行 `preview-language-impact` 并提交完整候选配置与当前 revisions
- **THEN** 返回影响摘要和与当前输入绑定的确认证明，不保存候选配置

#### Scenario: 未声明动作被拒绝
- **WHEN** Agent 对分类执行 publish 或提交动作 schema 之外的参数
- **THEN** 返回稳定输入或能力错误，不进入业务写操作

### Requirement: 内置 Provider 动态授权
通用工具 SHALL 先按 requiredAnyScopes 判断是否可见，再按目标内置模型检查精确 OAuth scope 和当前业务权限。博客 SHALL 使用 content 权限，站点 SHALL 使用 document 权限，通配匹配 SHALL 复用共享实现。

#### Scenario: 内容 scope 不能替代站点业务权限
- **WHEN** token 包含 `platform:site:write` 但当前用户缺少 `platform:document:write`
- **THEN** 站点配置更新被拒绝且不修改配置

#### Scenario: 站点 scope 不能写入内置博客
- **WHEN** token 只有站点 scopes 而没有 `platform:content:write`
- **THEN** 通用写工具可对站点显示，但博客写调用返回 `INSUFFICIENT_SCOPE`

#### Scenario: 模型发现按权限过滤
- **WHEN** 用户只有部分 scopes 或业务权限
- **THEN** 通用模型列表不暴露当前不可读的内置模型，不依赖隐藏工具作为唯一安全边界

#### Scenario: 权限在授权后收回
- **WHEN** 用户的 content 或 document 权限在 token 签发后被收回
- **THEN** 下一次通用内置调用按最新权限拒绝，不复用 Consent 时快照

### Requirement: Agent 实时指导工具
MCP SHALL 提供 `cms_get_guidance`，工具说明为“获取指导作为 Agent 的指导”。结果 SHALL 返回当前可用的模型发现、通用读写、动作、权限和错误恢复指引，以及 Skill Resource URI 与 revision。

#### Scenario: Agent 在内容操作前获取指导
- **WHEN** Agent 调用 `cms_get_guidance`
- **THEN** 返回先发现模型/分类、读取 native schema、携带 commandId/revision 和发布后复读的当前指引

#### Scenario: 指导按当前授权裁剪
- **WHEN** token 只有内容 scopes 或只有站点 scopes
- **THEN** 指导仅展示对应工作流，并说明其他能力需要重新 Consent，不把指导文本当成授权

#### Scenario: 指导包含错误恢复
- **WHEN** Agent 查看指导
- **THEN** 能区分 401、scope/业务权限、article/site revision 冲突和长调用查询真实状态的处理方式

### Requirement: 只读版本化 CMS Skill Resource
MCP SHALL 通过标准 Resources 暴露 `mosaic://skills/mosaic-cms/SKILL.md`，资源包含 Markdown 正文和稳定 revision。Skill SHALL 只读，后续更新 SHALL 通过受审资产发布，SHALL NOT 提供远程 Skill 写入工具。

#### Scenario: 客户端发现 Skill
- **WHEN** 已通过 Bearer 校验的客户端执行 resources/list
- **THEN** 返回 Skill URI、名称、text/markdown mimeType 和 revision

#### Scenario: 客户端读取 Skill
- **WHEN** 客户端使用精确 URI 执行 resources/read
- **THEN** 返回与项目 Skill 内容一致的 Markdown 和 revision；未知 URI 返回稳定资源错误

#### Scenario: 后续 Skill 更新可发现
- **WHEN** 受审 Skill 资产更新后客户端重新列出或读取资源
- **THEN** 客户端获得新 revision 和完整新内容，不需要 Agent 复制旧 Schema

### Requirement: 内置 Provider 安全审计
内置通用读写和动作调用 SHALL 记录成功或失败状态、requestId、内置 modelKey、recordKey 和稳定 failureCode。审计 SHALL NOT 保存文章正文、站点文案、完整配置、Skill 内容或 token。

#### Scenario: 内置文章操作可追踪
- **WHEN** Agent 通过通用工具创建、修订、发布或归档内置文章
- **THEN** 审计记录通用工具名、内置博客 modelKey 和文章 ID，不记录正文或版本内容

#### Scenario: 站点与指导操作可追踪
- **WHEN** Agent 预览或更新站点配置，或获取指导
- **THEN** 审计记录对应工具与受限目标，配置 copy 和 Skill 正文不进入审计

## MODIFIED Requirements

### Requirement: 工具输入共享契约
管理 API 与 MCP SHALL 使用一致的内容模型、记录和内置内容输入契约。自定义模型 JSON Schema SHALL 表达原必填项、字段枚举、revision、values 和 cursor pagination；内置 native schema SHALL 与业务 DTO/配置校验共同执行，并基于真实服务运行 contract tests。

#### Scenario: Schema 来源一致
- **WHEN** 管理 API 或 MCP 校验同一模型定义、记录 values 或内置文章 DTO
- **THEN** 两者接受与拒绝结果一致，不通过 MCP 绕过 class-validator、站点配置或语言校验

#### Scenario: 无效工具参数
- **WHEN** 工具调用缺少必填参数、混用自定义 values 与内置 input 分支或传入错误 revision 类型
- **THEN** 在读写前返回稳定输入错误，不绕过内容服务校验

#### Scenario: 内置 DTO 契约回归
- **WHEN** 对内置文章创建、修订、发布和站点更新运行基于真实 ArticleService/SiteService 的 contract tests
- **THEN** inputSchema、业务 DTO 校验和返回结构一致，commandId 与 revision 不被省略

#### Scenario: 十二个工具契约回归
- **WHEN** 对十二个自定义模型工具运行基于真实 ManagedContentService 的 contract tests
- **THEN** inputSchema、业务校验和返回结构保持一致，无仅靠 mock 通过的契约

### Requirement: Scopes 与实时业务授权
每个工具 SHALL 声明 requiredScope 或 requiredAnyScopes。tools/list SHALL 按 token scopes 过滤，tools/call SHALL 再按目标模型强制精确 scope，并实时加载用户角色和权限后调用公共服务执行模型或内置业务授权。

#### Scenario: 用户有权限但 token 无 scope
- **WHEN** 用户拥有写权限但 token 未获得 `platform:content:write`
- **THEN** 自定义写工具不显示，通用写调用对博客返回含 `INSUFFICIENT_SCOPE` 和 `httpStatus=403` 的 MCP 权限错误且不修改数据

#### Scenario: token 有 scope 但无模型 grant
- **WHEN** token 包含所需 scope 但用户对目标 explicit 模型无对应 grant
- **THEN** 返回含 `CONTENT_ACCESS_DENIED` 和 `httpStatus=403` 的 MCP 权限错误，且不读写目标模型数据

#### Scenario: 两层授权均通过
- **WHEN** token 有所需 scope 且用户有目标模型或内置业务权限
- **THEN** 通过公共内容服务执行操作并返回结果

#### Scenario: 权限在授权后变化
- **WHEN** 用户角色、模型 grant 或内置业务权限在 token 签发后被收回
- **THEN** 下一次 tools/call 使用最新权限并拒绝原操作，不复用授权时权限快照

#### Scenario: 管理授权边界不扩大
- **WHEN** token 请求 `platform:content-model:grant`、`platform:content:publish` 或其他未允许 scope
- **THEN** 拒绝该 scope，四个内容 scopes 与两个站点 scopes 不会隐式获得这些能力或彼此的资源权限

### Requirement: MCP 操作审计
每次 tools/call SHALL 记录 sub、client_id、grant_id、tool、受限目标标识、status、failureCode、duration 和 requestId。审计 SHALL 脱敏，写入失败 SHALL 告警降级但不阻塞已完成的内容操作。

#### Scenario: 成功操作被审计
- **WHEN** 工具成功读写自定义模型、内置文章、站点配置或指导
- **THEN** 审计包含完整白名单字段和成功状态，内置内容使用内置 modelKey 和 recordKey

#### Scenario: 拒绝和业务异常被审计
- **WHEN** 工具因 401、scope/grant/业务权限拒绝、revision 冲突、无效输入或依赖异常失败
- **THEN** 审计记录对应 status、稳定 failureCode 和 requestId，未验证身份的字段留空，且不修改不应修改的数据

#### Scenario: 审计脱敏
- **WHEN** 工具参数或结果包含 token、密码、正文 values、文章 HTML、站点 copy、Skill 正文或大体积 result
- **THEN** 审计不保存这些秘密或完整内容，仅保留白名单元数据

#### Scenario: 审计写入失败降级
- **WHEN** 内容操作已完成但审计写入失败
- **THEN** 内容结果不被回滚或重复执行，同时产生可观测的审计失败告警

#### Scenario: 失败审计进入平台统计
- **WHEN** MCP 工具失败并查询 operation-log 统计
- **THEN** 记录使用平台统一的 `failed` 状态并计入失败数，requestId 可串联 Portal/Core 请求

### Requirement: 公开入口与标准客户端兼容
单镜像和多容器 SHALL 通过 Portal 暴露同一 `/mcp` 及 metadata。Portal SHALL 转发协议所需方法、header、body 和流式响应，官方 MCP client、Pi 和 Claude Code SHALL 能完成授权、自定义内容、内置内容、指导和 Skill 闭环。

#### Scenario: 协议路径不落入默认站点
- **WHEN** 请求 `/mcp`、OAuth metadata 或 OAuth 端点
- **THEN** Portal 转发至 Core，默认站点不返回 404 HTML

#### Scenario: 官方客户端内容闭环
- **WHEN** 官方 MCP client 完成 OAuth 和初始化后调用建模、激活、写记录、查询、可见性及归档工具
- **THEN** 全部通过真实 ManagedContentService 完成且结果可再次读取

#### Scenario: 官方客户端内置内容与指导闭环
- **WHEN** 官方 MCP client 获得内容/站点 scopes 后读取指导和 Skill，发现分类，通过通用工具创建、修订、发布双语博客并更新站点配置
- **THEN** 全部通过真实业务服务完成，公开站点读取到对应文章和配置，Skill revision 可复读

#### Scenario: Pi 和 Claude Code 标准接入
- **WHEN** Pi 或 Claude Code 使用浏览器 OAuth 和 MCP 配置接入
- **THEN** 无需向 Agent 提供管理员密码即可完成相同内容闭环

#### Scenario: 新 transport 验收后的旧路径清理
- **WHEN** 官方 transport 通过初始化、工具、资源、错误和流式回归
- **THEN** 删除旧手写 JSON-RPC 分发及仅供旧 transport 使用的分支，不保留双生产入口
