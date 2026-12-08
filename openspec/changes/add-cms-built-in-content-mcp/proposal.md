# Proposal

## Why

当前 OAuth/MCP 只覆盖站点自定义模型，无法管理 Mosaic 已有的内置博客与站点配置。需要扩展真实内容运营能力，但不应为每种内置内容复制一整套专用工具，也不能把内置业务强行伪装成自定义 `values/definitionRevision` 记录。

同时，Agent 的操作指引不应只存在于客户端一次性安装的文档中。MCP 应提供可发现、可版本化的 Skill 和实时指导，使后续工作流更新能被客户端主动读取。

## What Changes

- 保留现有十二个自定义模型工具及其调用语义，通过 Content Provider Registry 增加内置分类、博客文章和站点配置描述。
- 复用 `cms_list_models`、`cms_get_model`、`cms_list_records`、`cms_get_record`、`cms_create_record`、`cms_update_record` 和 `cms_delete_record` 管理内置内容；模型描述提供 `inputSchema`、能力、revision 与 actions，内置分类只读。
- 新增一个通用 `cms_execute_record_action`，按模型描述执行博客发布和站点语言影响预览，不新增专用博客/站点工具。
- 新增 `cms_get_guidance`，说明为“获取指导作为 Agent 的指导”，返回当前模型发现、通用读写、权限、动作和错误恢复指引。
- 通过标准 MCP Resources 暴露只读、带 revision 的 `mosaic-cms` Skill；`cms_get_guidance` 返回资源 URI 和 revision，后续客户端可读取更新，不开放远程 Skill 写权限。
- 内置博客使用 `platform:content:read/write` 与当前用户同名权限；站点配置新增 `platform:site:read/write`，并检查当前 `platform:document:read/write`。通用工具按目标模型动态执行 scope 和业务权限校验。
- 保持 OAuth discovery、DCR、Consent、resource grant、审计和错误语义一致，并在韩国 dev 创建真实内置双语 Morphix 文章、更新站点配置、读取 Skill 与指导。

## Capabilities

### New Capabilities

无。Provider、指导工具和 Skill Resource 均属于现有 CMS MCP/OAuth 边界，不建立平行协议或内容存储。

### Modified Capabilities

- `cms-mcp-server`: 增加内置 provider 描述、通用内容适配、记录动作、动态业务权限、指导和 Skill Resource。
- `cms-oauth-server`: 将四个内容 scopes 扩展为额外包含站点读写的六个 scopes，旧 grant 不自动扩权。
- `cms-mcp-oauth-skill`: Agent 工作流改为先获取指导和 Skill、发现模型/分类，再通过通用工具管理内置内容。

## Impact

- `packages/core/src/system/mcp`: Provider Registry、内置适配器、通用 schema、动态权限、动作、指导、MCP Resources 与审计。
- `packages/core/src/system/oauth`: 六 scope allowlist、discovery、Consent、resource grant 与 token 投影。
- `packages/core/src/system/article`、`category`、`site`: 复用现有公共业务服务，不重写存储或发布逻辑。
- `.agents/skills/mosaic-cms`、Core Skill 资产、`docs/SDK.md`、开发者文档和真实验收脚本。
- 旧自定义内容调用不变；站点配置能力需要重新浏览器授权。Skill Resource 只读，不提供远程修改入口。
