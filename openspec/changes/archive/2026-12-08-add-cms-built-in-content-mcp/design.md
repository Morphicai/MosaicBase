# Design

## Context

现有 `/mcp` 由官方 SDK 处理 transport，十二个工具分发给 `ManagedContentService`。内置博客由 `ArticleService`/`CategoryService` 管理，站点配置由 `SiteService` 管理，三者的输入、revision、权限和生命周期不同。

本设计不把这些差异压进自定义 `values + expectedDefinitionRevision`，也不增加专用业务工具。通用工具通过 Content Provider Registry 发现目标，再将 native input 交给对应适配器。OAuth 从四个内容 scopes 扩展到六个 MCP scopes。

MCP 没有独立 Skill 协议原语；标准 Resources 可承载只读指导文档。Skill 不能成为远程任意写入入口。

## Goals / Non-Goals

**Goals:**

- 现有十二工具保持自定义模型兼容，新增 `cms_execute_record_action` 与 `cms_get_guidance`，总计 14 个工具。
- 以 `builtin.blog.category`、`builtin.blog.article`、`builtin.site.config` 描述内置能力。
- 复用现有业务服务，不新增表、不迁移内容、不建立自定义模型投影。
- 以标准 MCP Resources 暴露带 revision 的只读 Skill，并提供实时指导工具。
- 在韩国 dev 完成内置双语博客、站点配置、指导和 Skill 的真实 OAuth 验收。

**Non-Goals:**

- 不增加专用博客/站点工具，不增加分类写、媒体上传、文章恢复或永久删除。
- 不改变自定义模型的 values、definitionRevision、cursor、visibility 和 archive 语义。
- 不开放 Skill 远程修改，不把指导文本当成权限边界。
- 不让 OAuth token 直接调用普通管理 API，不引入第二套 transport。

## Decisions

### 1. Content Provider Registry 是内置能力唯一注册点

内置描述包含：

- `modelKey`、`kind`、`label`、`source: builtin`；
- `readScope/writeScope` 与 `readPermission/writePermission`；
- `capabilities`：list/get/create/update/archive/actions/visibility；
- `createInputSchema`、`updateInputSchema`、`listInputSchema`；
- `actions` 及各自 input schema；
- 固定 recordKey 规则、分页和 revision 说明。

三个内置描述：

| modelKey | 能力与底层服务 |
| --- | --- |
| `builtin.blog.category` | 只读 list/get；CategoryService |
| `builtin.blog.article` | list/get/create/update/archive/publish；ArticleService |
| `builtin.site.config` | `_singleton` get/update/preview-language-impact；SiteService |

自定义模型仍由 `ManagedContentService` 解析；modelKey 是否属于内置由 Registry 决定，不接受调用方自报 source。

内置模型定义不可通过 create/replace/activate/deactivate 工具修改。能力不支持时返回 `CONTENT_CAPABILITY_UNSUPPORTED`。

### 2. 通用读写保留自定义调用，内置调用使用 native `input`

现有自定义调用保持：

```json
{"modelKey":"articles","recordKey":"first","values":{"shared":{},"localized":{}},"expectedDefinitionRevision":1}
```

内置创建使用同一工具的 native input：

```json
{"modelKey":"builtin.blog.article","input":{"commandId":"uuid","title":"Morphix","content":"<p>正文</p>","categoryId":1,"language":"zh-CN","translationGroup":"uuid"}}
```

内置更新使用 `modelKey + recordKey=<articleId> + input`，input 包含 commandId、expectedRevision 和修订字段。站点更新使用 `_singleton` 和 SiteService 的完整 config/revisions。

通用 create/update schema 使用互斥分支：自定义 `values` 分支保持原必填项，内置 `input` 分支先验证对象形状，再由目标 provider 的 native schema 与业务 DTO 校验。不得为了兼容而放宽自定义必填项。

通用响应使用稳定 envelope：`recordKey`、可用时的 `revision/visible/archived`，以及 provider 白名单化后的 `native` 数据。Article 响应白名单包含 ID、分类、语言、translationGroup、状态、editRevision、current/published version 和创作字段；不返回无关 ORM 状态。Site 响应返回完整公开管理 config 与 revisions，不包含秘密。

### 3. 分类与分页走通用读取，不伪造自定义游标实现

`cms_list_records("builtin.blog.category")` 返回分类记录；分类只读，支持确定性分页。分类记录至少暴露 id、parentId、code、name/translations 和 sortWeight，供 Agent 选择 categoryId。

内置文章接受通用 `state=visible/hidden/archived/all`，分别映射 published/draft/archived/无状态过滤；`locale` 映射语言。`limit/cursor` 在适配层映射现有 page/pageSize，cursor 为适配层生成的 opaque 值并绑定 model/filter/limit，防止跨模型或篡改复用。自定义记录 cursor 仍由原服务生成，两者互不解析。

站点配置不列表，使用 `_singleton` 读取。

### 4. 一个通用动作工具处理 provider 声明的动作

`cms_execute_record_action` 输入为 `modelKey`、`recordKey`、`action`、`input`。

首批 actions：

- 博客 `publish`：commandId、versionId、expectedRevision，调用 ArticleService.publish。
- 站点 `preview-language-impact`：完整 config 与 revisions，调用 SiteService.previewLanguageImpact。

站点确认证明随后由通用 `cms_update_record` 携带 confirmation 提交。动作不由客户端任意命名进入服务，必须精确匹配 Registry 中目标模型的 action schema。

博客 archive 继续复用 `cms_delete_record`，input 使用 commandId 与 expectedRevision；站点不支持 delete/visibility/create。

### 5. 通用工具按目标动态执行 scope 与当前业务权限

工具元数据支持 `requiredScope` 或 `requiredAnyScopes`：

- 自定义模型管理工具保持原静态 scope。
- 通用读工具在 content read 或 site read 下可见；通用写/动作工具在 content write 或 site write 下可见。
- `cms_list_models` 按当前 scopes 和用户权限过滤内置描述。
- 调用具体内置模型时，适配器再要求该模型的精确 scope 与当前业务权限。

权限映射：

| Provider | OAuth scope | 当前用户权限 |
| --- | --- | --- |
| 内置博客 | `platform:content:read/write` | `platform:content:read/write` |
| 站点配置 | `platform:site:read/write` | `platform:document:read/write` |

权限匹配使用 `@mosaic-base/permission` 的 `matches`，保留 `*` 和资源通配，不使用 `perms.includes` 特判。`ManagedContentService` 的 per-model grant 逻辑保持原路径。

### 6. 六个 OAuth scopes 与旧 token 隔离

保留 `CONTENT_SCOPES` 四项，新增 `SITE_SCOPES = [platform:site:read, platform:site:write]`，以 `MCP_SCOPES` 用于 AS discovery、DCR、Consent、resource grant、resource server info 和 token scope 投影。

Consent 为站点读写提供明确中文说明并显示实际 scope。旧 token 只包含原 grant scopes，不会因服务端新增能力而获得站点访问。

### 7. DTO 与 JSON Schema 双重校验

通用 Ajv schema 负责工具分支与基础类型；provider native schema 负责内置字段白名单；调用 ArticleService 前再用 `plainToInstance` + class-validator 校验 Create/Update/Publish DTO，避免绕过管理 API ValidationPipe。

SiteService 继续校验完整 config、revisions、语言影响与媒体引用。Contract tests 同时覆盖 Ajv、DTO 和真实业务服务，不以 mock 或 schema 通过代替业务验收。

### 8. Skill 通过 MCP Resources 只读发布，指导工具提供入口

Skill 单一内容源放在 Core 资产 `src/system/mcp/assets/mosaic-cms/SKILL.md`，构建脚本确定性复制到 `dist/system/mcp/assets/`。项目 `.agents/skills/mosaic-cms/SKILL.md` 指向同一资产，避免两份内容漂移。

`McpSkillService` 懒读取资产并计算 SHA-256 revision，提供：

- `resources/list`：URI `mosaic://skills/mosaic-cms/SKILL.md`、名称、mimeType、revision。
- `resources/read`：返回精确 URI 的 Markdown 内容和相同 revision。
- `cms_get_guidance`：说明为“获取指导作为 Agent 的指导”，返回 Skill URI/revision、当前 scopes 可用的模型发现/读写/动作流程，以及 401、scope、revision 和超时恢复规则。

SDK Server capabilities 增加 resources；`listChanged:false`。客户端在后续连接或主动 resources/read 时获得更新，不提供 Skill 写入工具。

### 9. 审计使用受限逻辑目标

现有审计表无需迁移：

- 自定义模型继续 modelKey/recordKey。
- 内置博客使用 `modelKey=builtin.blog.article`、`recordKey=<articleId>`。
- 站点使用 `modelKey=builtin.site.config` 和 `_singleton`。

审计不写 title、HTML、values、SEO、copy、Skill 内容或完整配置。Resource 读取不包含业务数据，不记为内容写操作。

## Risks / Trade-offs

- [通用 schema 分支比专用工具复杂] → Registry 提供机器可读 native schema，Ajv/DTO/真实服务三层测试防止漂移。
- [通用工具在 tools/list 中不能完全表达每个模型的动态字段] → `cms_get_model` 与 `cms_get_guidance` 是强约束发现路径，不能只依赖静态工具描述。
- [双语文章需要多次写，可能部分完成] → 每次调用只对应一种语言；共享 translationGroup，失败后先按该组和语言查询，不自动重放。
- [旧 token 可见博客但不可见站点能力] → 按 scopes 分层的预期行为，文档明确重新 Consent。
- [Skill 内容更新被误认为远程配置写入] → Resource 明确只读，更新随受审 Core 资产发布，revision 可验证。

## Migration Plan

1. 无数据库迁移；部署新 Core，保留自定义模型、内置内容、OAuth client 和 JWKS。
2. 旧 token 继续原十二工具；内容 scopes 可使用内置博客，站点 scopes 需要重新 Consent。
3. 先验证 provider discovery、分类读取、指导和 Skill Resource，再创建双语内置文章和修改站点展示配置。
4. 通过公开文章与站点接口复读，检查审计和权限拒绝。
5. 回滚使用不可变旧 Core；新能力消失，已创建内容保持兼容，不执行数据清理。

## Open Questions

无。Skill 只读更新、通用动作、单语言写入与共享 translationGroup、站点验收不改变语言集合均已确定。
