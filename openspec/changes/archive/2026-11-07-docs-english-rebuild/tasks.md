# Tasks

执行者:Air(Hermes)。通用约定:

- 每批一个 commit 到 main,消息 `docs(en): …` / `docs(i18n): …`,结尾 `Co-Authored-By: Claude Code <noreply@anthropic.com>`;不混入无关改动;push 与否按用户当次授权。
- 每批验收命令:`pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`git diff --check`;重写完成的文件跑中文残留检查 `perl -CSD -ne '$c += tr/\x{4E00}-\x{9FFF}//; END{print $c+0}' <file>`(应为 0,代码值/品牌中文名除外)。
- 重写按 design「英文重构标准」执行:重构不是翻译,以代码为准核对事实,改完通读。
- 决策点 D1–D5 以 design 默认值执行;用户另有指示则以用户为准。

## 1. B0 基线与归档接线

- [x] 1.1 复跑基线留底:`pnpm check:docs`(预期 `{"ok":true,…}`)、`node --test scripts/check-docs.test.mjs`(预期全过)、`openspec validate --specs --strict`;记录到本变更 verification.md。
- [x] 1.2 F1 修复 docs/history 子模块接线(独立小提交):三面对账(主仓快照 / 工作树 / mosaic-doc HEAD)→ 有漂移先提交进 mosaic-doc → `git rm --cached -r docs/history` 后重新 `git add docs/history` 收敛为 gitlink → 验证 `git ls-tree HEAD:docs` 出现 `160000 commit`、`git submodule status` 输出该行、check:docs 仍绿。
- [x] 1.3 确认 zh-originals 归档约定:`docs/history/zh-originals/<原路径>.md`,只增不改。

## 2. B1 README 双语落位 + 语言政策

- [x] 2.1 `git mv README.zh-CN.md zh-CN/README.md`;内容保持"定位速览 + 快速开始 + 开发入口"三节,`#开发入口` 锚点保留;语言切换行改为双语指向——中文页的英文入口指向 `../README.md`,保持 "English / 简体中文" 切换样式。
- [x] 2.2 英文 README.md 语言切换行的中文入口改为 `zh-CN/README.md`;`README.zh-CN.md#开发入口` 引用改 `zh-CN/README.md#开发入口`。
- [x] 2.3 更新全部入链:以 `rg -n 'README\.zh-CN' -g '!docs/history/**'` 收口(已知 docs/ENVIRONMENT.md、docs/README.md、docs/DOCUMENTATION.md、docs/public-build/EXECUTION_PLAN.md、CLAUDE.md、examples/infra-demo/README.md);scripts/check-docs.mjs:8 roots 清单 `README.zh-CN.md` → `zh-CN/README.md`。
- [x] 2.4 docs/DOCUMENTATION.md 语言策略段改写为终态:英文是全部公开文档的规范语言;zh-CN/ 承载中文 README 导览;内部规划文档允许中文(列清单);废除"深层参考文档以简体中文维护、逐步补充英文"临时态。
- [x] 2.5 验收:check:docs + check-docs.test 绿;`rg -n 'README\.zh-CN' -g '!docs/history/**'` 零命中(除历史区)。

## 3. B2 门面与全局文档

- [x] 3.1 ARCHITECTURE.md 英文重构(深读版,可重排 1–9 节;L0/L1/L2 术语与依赖方向与 README 口径一致;与 README 手绘图互指)。
- [x] 3.2 ROADMAP.md 英文重构(阶段/依赖/判据;已完成项按现状收口)。
- [x] 3.3 TASKS.md 英文重构(重构精简:只留未完成与延期索引,状态以源码与真实证据核对;此后状态更新用英文)。
- [x] 3.4 AGENTS.md:中文三节(迭代期接口规则/开发测试数据规则/文档治理)转英文;**birdview 托管块逐字保留**(内容由用户侧撰写,经本任务树落盘)。
- [x] 3.5 CLAUDE.md 英文重构(表格、命令、链接保留;`zh-CN/README.md#开发入口` 已随 B1 更新;内容由用户侧撰写,经本任务树落盘)。
- [x] 3.6 docs/README.md 导航英文重构(任务动线重组;内部中文文档链接标 `(Chinese)`;ZEABUR/ARCHITECTURE.html 链接随 B6 处理可先改指历史区)。
- [x] 3.7 docs/DOCUMENTATION.md 其余章节英文重构(分工表、更新归档规则、对外质量、检查命令;语言策略已随 2.4)。
- [x] 3.8 各篇中文原稿 → docs/history/zh-originals/(随 B6 一次性入库,70 篇已推送 mosaic-doc e3a34ba);验收 + 中文残留检查。

## 4. B3 运维与部署

- [x] 4.1 docs/SELF_HOSTING.md、deploy/README.md 英文重构(命令逐条对 deploy/stack.sh、probe.mjs 核对)。
- [x] 4.2 docs/ENVIRONMENT.md、docs/PORT_ALLOCATION.md、docs/DEPLOY_MANIFEST.md、docs/DEPLOY_DELIVERY.md 英文重构(变量只写 key 名与契约)。
- [x] 4.3 docs/STORAGE.md、docs/CACHE.md、docs/INFRASTRUCTURE.md 英文重构(默认组合 SQLite/local/memory 与可选组合口径与 CLAUDE.md/README 一致)。
- [x] 4.4 docs/RELEASING.md、docs/SECURITY_MODEL.md、docs/SECURITY_FOR_CUSTOMERS.md 英文重构。
- [x] 4.5 中文原稿归档(随 B6 一次性入库);验收 + 中文残留检查。

## 5. B4 开发扩展、示例、包与 Skill

- [x] 5.1 docs/APPLICATIONS.md、docs/DEVELOPER_KIT.md、docs/SDK.md、docs/GATEWAY_SCOPE_ROUTING.md、docs/THIRD_PARTY_ONBOARDING.md 英文重构。
- [x] 5.2 docs/NAMING.md、docs/BRAND.md 英文重构(命名边界与品牌事实不变)。
- [x] 5.3 .agents/skills/mosaic-app-development/SKILL.md 英文重构(frontmatter 结构保留)。
- [x] 5.4 examples/{mosaic-shell,mosaic-service,infra-demo,auth-provider-custom-ui}/README.md 英文重构。
- [x] 5.5 活跃包 README 英文重构:mosaic-admin(180 行重点)、mosaic-site、optimus-next、shell、admin-embed、client-sdk、server-sdk、auth-ui、permission、platform-client、platform-permissions、common、order-service、marketing-service、partner-service、brand、optimus-cli(低优先);packages/brand/design/mosaic-retained-variants/README.md 说明段。
- [x] 5.6 mosaic-site/README.md 锚点 `#配置与启动` 改英文锚点后,更新 README.md 与 zh-CN/README.md 对应引用(两处均标"reference site config";两处引用随 B1 commit 落盘)。
- [x] 5.7 CHECK-ONLY 清单校对(design CHECK-ONLY 节):事实、链接、术语;顺手修 F4 残留的 (简体中文) 标注。
- [x] 5.8 中文原稿归档(随 B6 一次性入库);验收 + 中文残留检查。

## 6. B5 能力、认证与权限

- [x] 6.1 docs/CONTENT.md、docs/MEDIA.md、docs/SITE_CONFIGURATION.md、docs/TRANSLATIONS.md、docs/ADMIN_LOGIN.md 英文重构。
- [x] 6.2 AUTH 簇 15 篇英文重构(F6 合并:AUTH_ARCHITECTURE / AUTH_LOGIN_MODES_DESIGN / AUTH_TWO_PROVIDER_LOGIN_FLOWS 重叠段落合并去重;AUTH_BETTER_AUTH_MANAGEMENT 剔除过程流水只留当前态配置;口径:内置账号密码默认、Better Auth 可选)。
- [x] 6.3 packages/optimus-api/src/shared/guards/README.md、INITIALIZATION_GUARD.md 英文重构(权限执行在目标服务、Gateway 认证与平面准入的口径与 README/request-flow.svg 一致)。
- [x] 6.4 HTML 转 MD:docs/PERMISSION_GUIDE.html → docs/PERMISSIONS.md(精编)、PERMISSION_MODEL.html → docs/PERMISSION_MODEL.md(英文精编,可删减;UnifiedAuthGuard/RCAM 术语与 GLOSSARY 一致);原 HTML 归档与入链改指随 B6 一并执行;docs/README.md 与相关引用改指新 MD(已落盘)。
- [x] 6.5 中文原稿归档(随 B6 一次性入库);验收 + 中文残留检查。

## 7. B6 归档与收尾

- [x] 7.1 docs/ZEABUR.md → docs/history/;docs/ARCHITECTURE.html → docs/history/(F2 旧品牌),PERMISSION_GUIDE/PERMISSION_MODEL.html 一并归档;README/导航/入链改指历史区,标注 frozen。
- [x] 7.2 zh-originals 打包提交 mosaic-doc 并推送(e3a34ba),主仓更新 gitlink(随本批提交)。
- [x] 7.3 全仓公开路径中文残留扫描(`perl` CJK 计数,白名单=KEEP-ZH 清单 + zh-CN/ + 品牌中文名);超白名单即返修(GOOGLE_SETUP.md、oss README、GLOSSARY 标题三处已返修,余 12 文件均为白名单例外,见 verification.md)。
- [x] 7.4 英文 README 语言说明段收口(废除"deep reference docs … being translated progressively")。
- [x] 7.5 终验:`pnpm check:docs`、`node --test scripts/check-docs.test.mjs`、`pnpm check:packages`、`openspec validate --specs --strict`、`git diff --check` 全绿;结果写入 verification.md(记录日期、范围、实际命令输出)。
- [x] 7.6 交付报告:批次证据、归档清单、KEEP-ZH 白名单、剩余风险(见 verification.md);本变更按 openspec 流程归档。
