# Proposal

## Why

开源面的读者是国际开发者与自托管部署者,但公开动线上的深文档仍以简体中文维护:docs/ 47 篇指南里 46 篇中文,包级 README 约 15 篇中文,根目录 ARCHITECTURE / ROADMAP / TASKS / AGENTS / CLAUDE 全中文。英文 README 被迫反复标注"(简体中文)"、深链指向中文锚点,语言策略自己也承认这是临时态("深层参考文档当前以简体中文维护,逐步补充英文"——docs/DOCUMENTATION.md 语言策略)。上一轮治理已把过程/调研外迁 mosaic-doc 并重做了英文 README 门面,本轮把**公开动线的深文档收成英文**,并按"README 双语、其余中文可归档"收口。

用户本次要求逐条映射:

1. **做一次文档了解和治理,冗余的、不对外的文档不需要翻译** → 本变更先盘点分类(design 处置表),内部规划、过程与冻结文档明确不动、不翻译;
2. **不能只是翻译,应该是用英文表达的重构版本** → 重写标准见 design「英文重构标准」:按英文读者动线重组、以代码为准核对事实、允许合并与删减,禁止逐句对译与静默机翻;
3. **中文的文档可以归档** → 重写完成一篇,中文原稿随批归档 docs/history/zh-originals/;冻结中文文档(ZEABUR、旧品牌图页)直接归档 mosaic-doc;
4. **README 保持双语,中文采用单独的目录维护** → README.zh-CN.md 迁入 zh-CN/ 目录,根目录只留英文 README;中文导览内容保持"定位速览 + 快速开始 + 开发入口";
5. **先充分了解制定方案,实施交 Air** → 盘点已完成(见 design Context),tasks.md 即 Air 执行清单,每批自带验收命令。

## What Changes

- **公开动线英文重构(约 71 项,分 5 批)**:根目录门面与全局文档、docs/ 运维与能力指南、包级 README、examples、deploy 工具文档、应用开发 Skill——按重写标准转英文;文件名与被引用锚点保持稳定,链接全部重查。已英文的约 30 项只做校对。
- **README 双语落位**:README.zh-CN.md → `zh-CN/README.md`;全部入链(含 scripts/check-docs.mjs 根清单)同步更新;`#开发入口` 锚点保留。
- **中文内容归档**:重写一篇、归档一篇中文原稿到 docs/history/zh-originals/;docs/ZEABUR.md(冻结)与 docs/ARCHITECTURE.html(旧品牌 Optimus 图页)整篇归档。
- **治理修正(随批做)**:docs/DOCUMENTATION.md 语言策略改写(英文是全部公开文档的规范语言,zh-CN/ 承载中文导览,内部规划文档允许中文并列清单);docs/PERMISSION_GUIDE.html / PERMISSION_MODEL.html 转英文 Markdown 后归档 HTML;AUTH 文档簇互有重叠的段落合并;docs/history 子模块接线收敛(发现 F1,单独小提交)。
- **明确不动**:内部规划与过程中文文档(docs/public-build/**、PUBLIC_BUILD_REQUIREMENTS、PLATFORM_CAPABILITY_REQUIREMENTS、AUTH_ACCEPTANCE 等)、openspec/changes|specs 全部、旧后台 optimus-ui 与延期业务包(partner/marketing/order)的源码旁文档、冻结品牌设计素材——不翻译、不改写(理由与备选见 design 决策点 D1)。

## Non-Goals

- 不做逐节等量互译;不维护第二套全量中文文档树——中文只保留 README 导览。
- 不改任何代码、包、接口、产品配置;唯一例外是 scripts/check-docs.mjs 的 roots 清单(随路径迁移更新,行为不变)。
- 不动 openspec 语义;不清理/迁移 openspec/changes/archive(683 篇过程历史,如需外迁单独立项)。
- 不扩写产品能力;发现文档-代码漂移只修文档(以代码为准),不顺手改行为。
- 英文之外不新增语种。

## 角色视角

- **国际开发者/贡献者**:根 README → docs 索引 → 指南全英文,无"(简体中文)"跳转断层;ARCHITECTURE / AGENTS / 开发指南可直接读。
- **自托管部署者**:SELF_HOSTING、deploy、存储/缓存/安全说明全英文,配置契约完整、命令可复制。
- **业务应用开发者**:APPLICATIONS / SDK / DEVELOPER_KIT / 应用开发 Skill / examples 全英文。
- **中文读者**:README.zh-CN 保持双语入口(定位速览、快速开始、开发入口),深链指向英文正文。
- **执行者(Air/Hermes)**:tasks.md 分批清单,每批独立提交、独立验收,可脱离本会话推进。

## Capabilities

无行为规范变更(纯文档与文档治理)。文档语言与布局的约定变更落在 docs/DOCUMENTATION.md 语言策略段,不进 openspec/specs。
