# Design

## Context(盘点结论,2026-11-07)

全仓 Markdown 盘点(不含 docs/history 与 node_modules):**916 篇**。其中 openspec/changes 683 篇 + openspec/specs 89 篇 = 过程/规范历史,整体排除;其余 **144 篇**构成真实文档面,语言分布:

- **中文为主(cjk>80)约 110 篇**:docs/*.md 46/47(仅 GLOSSARY 英文)、docs/public-build/** 23、根目录 5(ARCHITECTURE/ROADMAP/TASKS/AGENTS/CLAUDE)、包级 README/源码旁文档约 25、examples 4、deploy/README、.agents/skills SKILL.md。
- **已英文约 30 篇**:README.md(196 行,门面已重做)、GLOSSARY、CONTRIBUTING、SECURITY、CHANGELOG、THIRD_PARTY_NOTICES、auth-sdk / auth-provider-* / client-sdk / mosaic-notes / content/mosaic-blog 等包与示例 README。

验证基线(动手前留底):`pnpm check:docs` → `{"ok":true,"documents":289,"references":1162}`;`node --test scripts/check-docs.test.mjs` → 8/8 pass;openspec CLI 1.13.1 在位。check:docs 校验本地链接/锚点,可用于捕获重写造成的断链。

## 发现(治理问题,带证据)

- **F1 docs/history 形态分裂(必须先修)**:`.gitmodules` 与 `submodule.docs/history.active` 声明子模块,工作树也是 mosaic-doc 检出(`docs/history/.git` → `.git/modules/docs/history`,HEAD a801443,clean);但主仓 HEAD 把 418 个文件按普通 blob 追踪——`git ls-tree HEAD:docs` 显示 `040000 tree … history` 而非 `160000 commit`。即"嵌入式仓库被当普通目录提交"的分裂态,DOCUMENTATION.md 约定的"更新主仓 gitlink"流程目前落不下去。归档批次(zh-originals 推送)之前必须收敛成真 gitlink。
- **F2 旧品牌图页**:docs/ARCHITECTURE.html 标题仍是「Optimus 当前架构」,docs/PERMISSION_*.html 标题「Optimus CMS …」;与 BRAND.md 现行命名冲突,属冻结素材。
- **F3 检查器硬编码路径**:scripts/check-docs.mjs:8 roots 含 `'README.zh-CN.md'`,README 迁目录时必须同步。
- **F4 英文 README 深链指向中文锚点**:README.md:140-141 链接 `packages/mosaic-site/README.md#配置与启动` 与 `README.zh-CN.md#开发入口`,并标"(简体中文)"。
- **F5 语言策略自认临时态**:docs/DOCUMENTATION.md 语言策略"深层参考文档当前以简体中文维护,逐步补充英文"与开源目标冲突,需改写为终态策略。
- **F6 AUTH 文档簇互有重叠**:AUTH_ARCHITECTURE / AUTH_LOGIN_MODES_DESIGN / AUTH_TWO_PROVIDER_LOGIN_FLOWS 有重复叙述;权限说明分散在 PERMISSION_GUIDE.html、optimus-api guards README 与 SECURITY_MODEL。重写时合并,不是逐篇直译。
- **F7 保留模块文档带"未交付"标注**:如 packages/optimus-api/src/system/dictionary/DICTIONARY_API.md 自述"保留的 Core 字典模块参考,不代表 mosaic-admin 已交付"——属内部/保留说明,不进公开动线。

## 分类与处置(三分法)

判据(doc-governance 六轴):活文档(公开动线)→ EN-REBUILD;活文档(内部规划/过程/源码旁遗留)→ KEEP-ZH 不翻译;冻结/冗余/被取代 → ARCHIVE。已英文的 → CHECK-ONLY 校对。

### EN-REBUILD(公开活文档,≈71 项)

| 批 | 文件 |
| --- | --- |
| B2 门面全局 | ARCHITECTURE.md、ROADMAP.md、TASKS.md、AGENTS.md、CLAUDE.md、docs/README.md、docs/DOCUMENTATION.md |
| B3 运维部署 | docs/SELF_HOSTING.md、deploy/README.md、docs/ENVIRONMENT.md、docs/STORAGE.md、docs/CACHE.md、docs/INFRASTRUCTURE.md、docs/PORT_ALLOCATION.md、docs/DEPLOY_MANIFEST.md、docs/DEPLOY_DELIVERY.md、docs/RELEASING.md、docs/SECURITY_MODEL.md、docs/SECURITY_FOR_CUSTOMERS.md |
| B4 开发扩展 | docs/APPLICATIONS.md、docs/DEVELOPER_KIT.md、docs/SDK.md、docs/GATEWAY_SCOPE_ROUTING.md、docs/THIRD_PARTY_ONBOARDING.md、docs/NAMING.md、docs/BRAND.md、.agents/skills/mosaic-app-development/SKILL.md、examples/{mosaic-shell,mosaic-service,infra-demo,auth-provider-custom-ui}/README.md |
| B4 包 README | packages/{mosaic-admin,mosaic-site,optimus-next,shell,admin-embed,client-sdk,server-sdk,auth-ui,permission,platform-client,platform-permissions,common,order-service,marketing-service,partner-service}/README.md、packages/brand/README.md、packages/brand/design/mosaic-retained-variants/README.md 说明段、packages/optimus-cli/README.md(低优先) |
| B5 能力内容 | docs/CONTENT.md、docs/MEDIA.md、docs/SITE_CONFIGURATION.md、docs/TRANSLATIONS.md、docs/ADMIN_LOGIN.md |
| B5 认证 | docs/AUTH_ARCHITECTURE.md、AUTH_RCAM_MODEL、AUTH_ACCOUNT_IDENTIFIER_MODEL、AUTH_TWO_PROVIDER_LOGIN_FLOWS、AUTH_REALM_DOMAIN_EXAMPLES、AUTH_ADAPTER_METHOD_EXPOSURE、AUTH_ADMIN_SSO、AUTH_TENANT_SSO、AUTH_PROVIDER_EXTENSION_PROTOCOL、AUTH_PROVIDER_ADMIN_COMPONENTS、AUTH_LOGIN_MODES_DESIGN、AUTH_UI_PRESENTATION、AUTH_BETTER_AUTH_MANAGEMENT、AUTH_SUPABASE_PHONE_OTP、AUTH_PHONE_OTP_RISK(共 15) |
| B5 源码旁 | packages/optimus-api/src/shared/guards/README.md、packages/optimus-api/INITIALIZATION_GUARD.md |
| B5 HTML 转 MD | docs/PERMISSION_GUIDE.html → docs/PERMISSIONS.md(精编)、docs/PERMISSION_MODEL.html → docs/PERMISSION_MODEL.md(精编),原 HTML 归档 |

### KEEP-ZH(不翻译、不改写,理由:内部规划/过程中文/保留遗留,rule 1)

- docs/public-build/**(23 篇:EXECUTION_PLAN、CURRENT_STATE、ITERATION_DIRECTION、ADMIN_FUNCTION_VERIFICATION、ADMIN_MIGRATION_REFERENCE、ADMIN_UI_COMPONENT_AUDIT、tasks/01–17)——团队日常规划语言,翻译只增维护负担;
- docs/PUBLIC_BUILD_REQUIREMENTS.md(主需求总表)、docs/PLATFORM_CAPABILITY_REQUIREMENTS.md(长期需求基线)、docs/AUTH_ACCEPTANCE.md(验收边界);
- packages/optimus-ui/**(14 篇旧后台文档,CLAUDE.md 已声明不属默认组合);
- packages/marketing-service/src/business/**(2)、packages/partner-service/src/business/**(3)、packages/order-service 遗留说明——延期业务;
- packages/optimus-api/{src/system/dictionary/DICTIONARY_API.md,src/system/database-backup/README.md,src/system/oss/OSS_GUIDE.md,test/README.md}——保留模块/测试环境说明;
- packages/brand/design/{mosaic-layer-palette-study-v2/REVIEW.md,mosaic-retained-variants/README.md}——冻结设计素材(DOCUMENTATION.md 既有约定);
- openspec/changes|specs 全部(772 篇)——过程与规范历史,与文档语言目标无关。

英文导航(docs/README.md 重写后)链接上述文档时标注 `(Chinese)`,与现行 README 做法一致。

### ARCHIVE(冻结/冗余,归档 mosaic-doc)

- docs/ZEABUR.md——Zeabur 已停服,冻结存档,整篇归档,README/导航链接改指 docs/history;
- docs/ARCHITECTURE.html——旧品牌「Optimus 当前架构」图页,被 ARCHITECTURE.md + README 手绘图取代;
- docs/PERMISSION_GUIDE.html、PERMISSION_MODEL.html——转 MD 后归档 HTML;
- **每篇 EN-REBUILD 的中文原稿** → docs/history/zh-originals/(只增不改,rule 3)。

### CHECK-ONLY(已英文,校对事实与链接)

README.md、docs/GLOSSARY.md、CONTRIBUTING.md、SECURITY.md、CHANGELOG.md、THIRD_PARTY_NOTICES.md、.impeccable.md、packages/{auth-sdk,auth-provider-better-auth-service,auth-provider-remote-sample,client-sdk}/README.md、examples/mosaic-notes/README.md、packages/mosaic-site/docs/AUTH_USAGE.md、packages/mosaic-site/src/components/oss/README.md、content/mosaic-blog/README.md、packages/mosaic-admin/{AGENTS.md,CLAUDE.md,src/components/ui/*,vendor/*}。

## 英文重构标准(rule 2:重构不是翻译)

1. **读者动线优先**:按"任务 → 参考"重组章节,不逐节对位中文;先讲读者能做什么,再讲内部机制。
2. **术语与命名**:术语按 docs/GLOSSARY.md(英文为准);产品名 Mosaic Base(短 Mosaic),包名 `@mosaic-base/*`,目录旧名按 docs/NAMING.md 注明;品牌表述按 docs/BRAND.md。
3. **事实核对(六轴融入)**:命令、路径、端口、flag、页面名、包名逐一对源码核对;发现漂移以代码为准修文档,并顺手修同主题文档的矛盾点(F6 合并)。禁止把内部流水、验收记录、"待实施"旧状态带进公开指南。
4. **语言**:自然技术英语,主动语态、短段落;表格/列表/代码块保留;不留中文句子(代码值、品牌中文名、界面文案原文除外);不逐句对译、不静默机翻、不留翻译腔;每篇定稿前通读一遍以英文读者视角删冗余。
5. **结构自由**:允许合并、拆分、删除段落;删减准绳是"三个月后新读者会否误解现状";标题改写后核对入链锚点(见下),被引用的锚点名保持不变(如 `#开发入口`)。
6. **链接收口**:相对路径重算;指向中文旧稿的深链改指英文新版;每批跑 `pnpm check:docs` 必须绿。
7. **对外质量红线**(沿用 DOCUMENTATION.md):不出现默认密码、机器私有路径、凭据值、测试验证码绕过;秘密一律变量名/受保护环境。

## README 双语与目录设计

- 根目录只留英文 README.md;README.zh-CN.md 整体迁入 **zh-CN/README.md**(决策点 D4 备选 docs/zh-CN/),内容仍为"定位速览 + 快速开始 + 开发入口"三节,保持精简,不逐节互译。
- 语言切换:英文 README 的中文入口指向 `zh-CN/README.md`,中文 README 的英文入口指向 `../README.md`;两边保持 "English / 简体中文" 双语切换行。
- `#开发入口` 锚点在 zh-CN/README.md 保留;入链全量更新(已知:README.md 两处、docs/ENVIRONMENT.md、docs/README.md、docs/DOCUMENTATION.md、docs/public-build/EXECUTION_PLAN.md、CLAUDE.md、examples/infra-demo/README.md;以 `rg -n 'README\.zh-CN' -g '!docs/history/**'` 收口为准),scripts/check-docs.mjs:8 roots 改为 `zh-CN/README.md`。
- 英文 README 文档地图段与语言说明段随 B2/B6 更新:"deep reference docs are currently maintained in Simplified Chinese" 改为终态表述。

## 归档机制(mosaic-doc / docs/history)

- 归档库是私有仓 mosaic-doc,经 docs/history 子模块挂载,只增不改;流程:子模块内提交并推送 → 主仓更新 gitlink(DOCUMENTATION.md 既有约定)。
- **前置:F1 修复**(独立小提交,B0):
  1. 对账 `git -C docs/history status`、`git diff --stat HEAD -- docs/history`(工作树=子模块检出=主仓快照三者一致,有漂移先提交进 mosaic-doc);
  2. 收敛 gitlink:`git rm --cached -r docs/history` 后重新 `git add docs/history`(以嵌入仓库记 gitlink),必要时 `git update-index --add --cacheinfo 160000,<sha>,docs/history`;
  3. 验证:`git ls-tree HEAD:docs` 出现 `160000 commit … history`;`git submodule status` 输出该行;`pnpm check:docs` 仍绿(链接指工作树文件,仍在)。
- zh-originals 约定:`docs/history/zh-originals/<原路径>.md`,只增不改;每批 EN-REBUILD 完成后统一入库并更新 gitlink(B6 收口一次亦可,批量降成本)。

## 决策点(需用户确认,默认值已选)

- **D1 内部中文文档**:默认 KEEP-ZH 原地保留(不翻译不归档)。备选(激进):public-build/** 与需求文档整体归档,主仓公开面几乎零中文——改动面大,涉及 CLAUDE.md/TASKS 引用,另行排批。
- **D2 TASKS/ROADMAP 英文化**:默认英文重构(被英文 README 文档地图引用);代价是此后状态更新用英文写。备选:保留中文、导航标注 (Chinese)。
- **D3 中文原稿归档**:默认 zh-originals 全量归档(显式留存);备选:仅依赖 git 历史,不占 mosaic-doc。
- **D4 中文目录名**:默认根级 zh-CN/;备选 docs/zh-CN/。
- **D5 ARCHITECTURE.html**:默认归档(旧品牌、被新图取代);备选:改名留作历史图页入口。

## 风险与回滚

- **锚点/链接破坏**:check:docs 校验链接与锚点,每批必跑;入链清单在 B1/B6 双查。
- **翻译腔与事实漂移**:重写标准 3/4 约束 + 每批抽查 2–3 篇对照源码;发现漂移的修正随批提交并写明。
- **执行偏差(Air)**:每批独立 commit,可单独 revert;zh-originals 保底中文内容不丢;不动代码使爆炸半径限于文档。
- **维护语言变化**:TASKS/ROADMAP 此后英文维护(若 D2 确认),写进 DOCUMENTATION.md 语言策略,避免回潮。
- **F1 修复操作 git 层面**:动手前 `git submodule status` 与三面对账留底;失败即停,不动用户既有改动。
