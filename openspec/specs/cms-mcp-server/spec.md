# CMS MCP Server Specification

## Purpose

为标准 MCP 客户端提供受 OAuth 保护的站点内容管理入口，使 Agent 能发现和调用自定义模型与内置内容工具，同时确保 scope、实时用户权限、模型或业务授权、输入契约和审计在每次调用中一致执行。

## Requirements

### Requirement: 标准 MCP Streamable HTTP 端点
CMS SHALL 通过统一 Streamable HTTP transport 提供 `/mcp`，支持 initialize、initialized notification、ping、tools/list 和 tools/call。协议版本、内容协商、JSON/SSE、session 和传输错误 SHALL 由同一 transport 处理，SHALL NOT 保留手写 JSON-RPC method switch。

#### Scenario: 标准客户端初始化
- **WHEN** 官方 MCP client 携带有效 Bearer token 发起 initialize 和 initialized notification
- **THEN** 完成协议协商并返回工具能力与服务端信息

#### Scenario: 客户端发现与调用工具
- **WHEN** 已初始化客户端执行 ping、tools/list 和 tools/call
- **THEN** transport 按协议返回响应，业务工具结果保持 MCP content 契约

#### Scenario: 不支持的协议请求
- **WHEN** 客户端发送不支持的方法、版本、Accept 或无效 session 请求
- **THEN** transport 返回标准协议或 HTTP 错误，不进入业务工具执行

#### Scenario: 流式响应保持完整
- **WHEN** transport 使用 SSE 或流式 HTTP 返回协议数据
- **THEN** Portal 原样转发状态、header、body 和流，不包装为站点页面或应用 ResultData

#### Scenario: transport 读取原始请求体
- **WHEN** `/mcp` 收到 malformed JSON、过大 body 或同时存在 Accept 与 JSON 错误
- **THEN** MCP transport 自己读取 body 并返回标准解析、413 或内容协商错误，不被全局 Nest parser 截获

#### Scenario: 长调用结果可解释
- **WHEN** tools/call 超过普通 Portal 请求超时或客户端取消
- **THEN** 使用 MCP 专用超时、心跳和取消语义；调用方获得查询真实写入状态的指引，不将 502 等同于未写入或盲目重试

### Requirement: Bearer 校验与当前授权状态
`/mcp` SHALL 校验 OAuth access token 的 introspection、固定 MCP resource、token 类型、grant、用户和来源当前状态。仅离线验签 SHALL NOT 视为充分授权。

#### Scenario: 缺少或无效 token
- **WHEN** 请求缺少 Bearer token，或 token 无效、过期、撤销、audience/type 错误
- **THEN** 返回 401 和指向 Protected Resource Metadata 的 `WWW-Authenticate`，不暴露工具或执行操作

#### Scenario: introspection 非活跃
- **WHEN** token 签名有效但 introspection、grant、credentialVersion 或来源 epoch 已失效
- **THEN** 拒绝请求且不按离线 payload 恢复访问

#### Scenario: 有效授权进入工具层
- **WHEN** token 活跃且 audience/type、用户和 grant 当前状态均有效
- **THEN** 将已验证的 sub、client_id、grant_id 和 scopes 传入工具授权与审计上下文

### Requirement: 站点内容管理工具（12 个）
MCP SHALL 提供 `cms_list_models`、`cms_get_model`、`cms_create_model`、`cms_replace_candidate`、`cms_activate_model`、`cms_deactivate_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record`、`cms_delete_record` 和 `cms_set_record_visibility`，并保持归档及 optimistic revision 语义。

#### Scenario: Agent 创建并激活模型
- **WHEN** Agent 依次调用 `cms_create_model` 和带 expectedCandidateRevision 的 `cms_activate_model`
- **THEN** 创建候选定义并激活，返回当前 candidate/definition revision

#### Scenario: Agent 建模迭代
- **WHEN** Agent 使用最新 expectedCandidateRevision 调用 `cms_replace_candidate`
- **THEN** 更新候选定义且生效定义保持独立，直至再次激活

#### Scenario: Agent 创建和读取记录
- **WHEN** Agent 使用 modelKey、recordKey、values 和 expectedDefinitionRevision 创建记录后查询该记录
- **THEN** 返回相同 recordKey、revision、visible 和多语言 values

#### Scenario: 归档和可见性保持写安全
- **WHEN** Agent 使用正确 expectedRevision 调用归档或可见性工具
- **THEN** 分别软归档记录或修改 visible；过期 revision 返回 `CONTENT_REVISION_CONFLICT`

#### Scenario: 游标分页
- **WHEN** Agent 使用上一次响应原样返回的 opaque nextCursor、合法 limit 和 `visible/hidden/archived/all` state 调用 `cms_list_records`
- **THEN** 返回稳定记录页和下一页 nextCursor，不使用裸 recordKey、page/pageSize 或不存在的 active 状态

### Requirement: 工具输入共享契约
管理 API 与 MCP SHALL 使用同一内容模型和记录输入契约。十二个工具的 JSON Schema SHALL 表达必填项、字段枚举、revision、values 和 cursor pagination，并基于真实内容服务执行 contract tests。

#### Scenario: Schema 来源一致
- **WHEN** 管理 API 或 MCP 校验同一模型定义或记录 values
- **THEN** 两者接受与拒绝结果一致，字段类型来自同一内容字段类型集合

#### Scenario: 无效工具参数
- **WHEN** 工具调用缺少必填参数、使用不支持字段类型或传入错误 revision 类型
- **THEN** 在读写前返回稳定输入错误，不绕过内容服务校验

#### Scenario: 十二个工具契约回归
- **WHEN** 对十二个工具运行基于真实 ManagedContentService 的 contract tests
- **THEN** inputSchema、业务校验和返回结构一致，无仅靠 mock 通过的契约

### Requirement: Scopes 与实时业务授权
每个工具 SHALL 声明唯一 requiredScope。tools/list SHALL 按 token scopes 过滤，tools/call SHALL 再次强制 scope，并实时加载用户角色和权限后调用公共内容服务执行 per-model 授权。

#### Scenario: 用户有权限但 token 无 scope
- **WHEN** 用户拥有写权限但 token 未获得 `platform:content:write`
- **THEN** tools/list 不返回写工具，强行调用返回含 `INSUFFICIENT_SCOPE` 和 `httpStatus=403` 的 MCP 权限错误且不修改数据

#### Scenario: token 有 scope 但无模型 grant
- **WHEN** token 包含所需 scope 但用户对目标 explicit 模型无对应 grant
- **THEN** 返回含 `CONTENT_ACCESS_DENIED` 和 `httpStatus=403` 的 MCP 权限错误，且不读写目标模型数据

#### Scenario: 两层授权均通过
- **WHEN** token 有所需 scope 且用户有目标模型业务权限
- **THEN** 通过公共内容服务执行操作并返回结果

#### Scenario: 权限在授权后变化
- **WHEN** 用户角色或模型 grant 在 token 签发后被收回
- **THEN** 下一次 tools/call 使用最新权限并拒绝原操作，不复用授权时权限快照

#### Scenario: 管理授权边界不扩大
- **WHEN** token 请求 `platform:content-model:grant` 或 `platform:content:publish`
- **THEN** 拒绝该 scope，且四个允许 scopes 不会隐式获得这些能力

### Requirement: 统一 MCP 错误语义
Bearer transport 错误与 tools/call 错误 SHALL 分层处理。参数、权限、业务和内部异常 SHALL 使用同一归一化结果为客户端与审计提供稳定 failureCode，SHALL NOT 直接暴露普通 Error 或原始异常消息作为契约。

#### Scenario: 无效工具参数
- **WHEN** 工具缺少 modelKey/revision、revision 非整数或参数不符合共享 contract
- **THEN** 读写前返回 JSON-RPC InvalidParams 和 `CONTENT_INPUT_INVALID`，不落入创建语义或通用内部错误

#### Scenario: 未知工具
- **WHEN** 客户端调用未注册工具
- **THEN** 返回 JSON-RPC InvalidParams 和 `MCP_TOOL_NOT_FOUND`，不进入内容服务

#### Scenario: 业务冲突
- **WHEN** 内容服务返回 revision 冲突、记录已归档或模型已存在
- **THEN** 返回 `isError:true` 的工具结果及对应稳定 failureCode，客户端可读取最新状态后安全重试

#### Scenario: 未预期内部异常
- **WHEN** 工具发生未分类依赖或数据库异常
- **THEN** 返回 `MCP_INTERNAL_ERROR`，敏感细节仅进入受控服务端日志，审计保留 requestId

### Requirement: MCP 操作审计
每次 tools/call SHALL 记录 sub、client_id、grant_id、tool、modelKey、recordKey、status、failureCode、duration 和 requestId。审计 SHALL 脱敏，写入失败 SHALL 告警降级但不阻塞已完成的内容操作。

#### Scenario: 成功操作被审计
- **WHEN** 工具成功读写内容
- **THEN** 审计包含完整白名单字段和成功状态

#### Scenario: 拒绝和业务异常被审计
- **WHEN** 工具因 401、scope/grant 拒绝、revision 冲突、无效输入或依赖异常失败
- **THEN** 审计记录对应 status、稳定 failureCode 和 requestId，未验证身份的字段留空，且不修改不应修改的数据

#### Scenario: 审计脱敏
- **WHEN** 工具参数或结果包含 token、密码、正文 values 或大体积 result
- **THEN** 审计不保存这些秘密或完整内容，仅保留白名单元数据

#### Scenario: 审计写入失败降级
- **WHEN** 内容操作已完成但审计写入失败
- **THEN** 内容结果不被回滚或重复执行，同时产生可观测的审计失败告警

#### Scenario: 失败审计进入平台统计
- **WHEN** MCP 工具失败并查询 operation-log 统计
- **THEN** 记录使用平台统一的 `failed` 状态并计入失败数，requestId 可串联 Portal/Core 请求

### Requirement: 公开入口与标准客户端兼容
单镜像和多容器 SHALL 通过 Portal 暴露同一 `/mcp` 及 metadata。Portal SHALL 转发协议所需方法、header、body 和流式响应，官方 MCP client、Pi 和 Claude Code SHALL 能完成授权与内容闭环。

#### Scenario: 协议路径不落入默认站点
- **WHEN** 请求 `/mcp`、OAuth metadata 或 OAuth 端点
- **THEN** Portal 转发至 Core，默认站点不返回 404 HTML

#### Scenario: 官方客户端内容闭环
- **WHEN** 官方 MCP client 完成 OAuth 和初始化后调用建模、激活、写文章、查询、可见性及归档工具
- **THEN** 全部通过真实内容服务完成且结果可再次读取

#### Scenario: Pi 和 Claude Code 标准接入
- **WHEN** Pi 或 Claude Code 使用浏览器 OAuth 和 MCP 配置接入
- **THEN** 无需向 Agent 提供管理员密码即可完成相同内容闭环

#### Scenario: 新 transport 验收后的旧路径清理
- **WHEN** 官方 transport 通过初始化、工具、错误和流式回归
- **THEN** 删除旧手写 JSON-RPC 分发及仅供旧 transport 使用的分支，不保留双生产入口
