# Tasks

## 1. OAuth scopes 与 Consent

- [x] 1.1 增加 `SITE_SCOPES` 与六项 `MCP_SCOPES`，接入 discovery、DCR、resource grant 和 access-token scope 投影；用 OAuth protocol integration tests 验证六 scope 注册、授权、token 和未允许 scope 拒绝。
- [x] 1.2 为站点读取/写入补充 Consent 文案和实际 scope 展示；用集成测试验证四-scope 旧 token 没有站点模型且强行调用返回 `INSUFFICIENT_SCOPE`，新 Consent 才包含站点权限。

## 2. Provider Registry 与通用输入契约

- [x] 2.1 实现内置分类、文章、站点配置的 Registry 描述，包含 source、能力、native schema、revision 和 actions；用 registry tests 验证 modelKey 唯一、source 不可自报、内置模型不可被通用建模工具修改。
- [x] 2.2 扩展现有通用 create/update/delete/list/get schema 的自定义 values 与内置 input 分支；用 Ajv 测试验证原自定义必填项不变、分支不可混用、无效输入在读写前被拒绝。
- [x] 2.3 为工具增加 requiredAnyScopes 和目标 provider 的动态 scope/业务权限策略，使用共享 `matches`；用权限测试验证工具发现过滤、精确 scope、document/content 权限及权限收回。

## 3. 内置 Provider 适配器

- [x] 3.1 实现分类通用 list/get、确定性分页和响应白名单；用真实 CategoryService/SQLite tests 验证 ID、层级、code、translations 和 categoryId 可用于博客创建。
- [x] 3.2 实现文章通用 list/get 的 state/locale/cursor 适配与稳定 envelope；用真实 ArticleService tests 验证分页 cursor 绑定模型/过滤条件、当前版本和 revision。
- [x] 3.3 实现文章通用 create/update/delete，接入 class-validator DTO 适配并保留 commandId、translationGroup、HTML 清理和 revision；用真实服务 tests 验证双语草稿、修订、归档、重复 slug 和过期 revision。
- [x] 3.4 实现通用 `cms_execute_record_action` 的博客 publish 和站点 preview-language-impact；用真实服务 tests 验证 action allowlist、versionId/revision 和影响证明不保存候选配置。
- [x] 3.5 实现站点 singleton 通用 get/update 和内置审计目标；用真实 SiteService tests 验证展示文案、语言确认、公开复读、`SITE_REVISION_CONFLICT` 和正文/copy 不落审计。

## 4. Agent 指导与 Skill Resource

- [x] 4.1 新增 `cms_get_guidance`，说明为“获取指导作为 Agent 的指导”，按当前 scopes 返回发现、通用读写、动作和恢复指引；用 service/transport tests 验证返回 Skill URI/revision 且不扩大权限。
- [x] 4.2 建立 Core 单一 Skill 资产及项目 Skill 同源引用，扩展确定性构建复制；用构建与内容一致性检查验证 src、dist 和项目 Skill 是同一内容。
- [x] 4.3 使用官方 SDK 增加 resources/list 与 resources/read，发布只读 `mosaic://skills/mosaic-cms/SKILL.md`；用 transport integration tests 验证 Markdown、revision、未知 URI、Bearer 保护和无远程 Skill 写入入口。

## 5. 文档与验收工具

- [x] 5.1 更新 Skill 和 `docs/SDK.md`/开发者旅程，说明先获取指导、模型/分类发现、通用 values/input 分支、动作、分页和 scope 重授权；运行文档检查并用真实 tools/list/model 描述核对。
- [x] 5.2 扩展真实客户端验收脚本，覆盖指导、Skill Resource、内置分类、双语文章、站点配置、公开读取和权限错误；编译并确认脚本不打印 token、密码或完整秘密配置。

## 6. 集成验证与真实 Morphix 内容

- [x] 6.1 运行 Core 全量、OAuth/MCP transport、Portal、文档、权限、deployment files 和 OpenSpec strict checks；修复回归并记录结果，确保原十二工具行为不变。
- [x] 6.2 构建并部署不可变 Core 镜像到韩国 dev，先验证四-scope 旧 token 的自定义/博客能力和站点拒绝，再完成六-scope Consent；读取新版指导与 Skill。
- [x] 6.3 仅通过已授权 MCP 发现内置分类，创建真实中英文 Morphix 内置文章、修订、通用发布，修改站点名称/首页文案/SEO；从公开文章与站点接口复读，并检查权限、过期 revision、审计和原有内容保留。
- [x] 6.4 同步主 specs 和最终文档，提交实现与部署/回滚证据；确认工作区无无关改动并准备独立评审和归档。
