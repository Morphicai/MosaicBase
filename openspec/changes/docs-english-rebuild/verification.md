# Verification — docs-english-rebuild

执行者:Air(Hermes)。日期起始:2026-11-07。基线 HEAD:8aa3f1ee(方案入库提交)。

## B0 基线留底(2026-11-07,F1 修复前)

环境:pnpm 9.15.9 / node v22.23.3;`pnpm install --frozen-lockfile` 完成;
openspec CLI 本机缺失,已安装 `@fission-ai/openspec@1.13.1`(与 design 记录版本一致)。

| 检查 | 实际输出 | 判定 |
| --- | --- | --- |
| `pnpm check:docs` | `openspec/changes/docs-english-rebuild/design.md: missing docs/history/.git` → exit 1 | 单点失败,原因即 F1(本克隆 docs/history 无子模块检出,design.md 反引号引用的 docs/history/.git 不存在);F1 修复后复跑转绿 |
| `node --test scripts/check-docs.test.mjs` | tests 8 / pass 8 / fail 0 | 通过 |
| `openspec validate --specs --strict` | `Totals: 89 passed, 0 failed (89 items)` | 通过 |
| `git diff --check` | clean | 通过 |

说明:方案预期 check:docs 为 ok:true,对应"子模块已检出"的常态克隆;本克隆处于 F1 分裂态故为上述单点失败,未作任何掩盖,原样记录。

## B0/F1 修复(2026-11-07)

三面对账:

- 主仓快照(修复前 HEAD 8aa3f1ee)docs/history:418 个普通文件;
- `git clone git@github.com:Morphicai/mosaic-doc.git /tmp/mosaic-doc-f1` → checkout `a801443ed1478e957613802e28fccf9d50172ba3`,工作树 clean,418 个文件;
- `diff -r --exclude=.git docs/history /tmp/mosaic-doc-f1` → **无差异**(exit 0,0 行输出)。无需向 mosaic-doc 提交任何内容。

原子转换(其间无任何 commit):`git rm --cached -r docs/history`(418 条从索引移除,磁盘文件不动)→ `mv docs/history /tmp/history-plain-backup` → `mv /tmp/mosaic-doc-f1 docs/history` → `git add docs/history`(嵌入仓库记 gitlink)。

验证:

- `git ls-files -s docs/history` → `160000 a801443ed1478e957613802e28fccf9d50172ba3 0 docs/history`
- 提交后 `git ls-tree HEAD:docs` → `160000 commit a801443ed1478e957613802e28fccf9d50172ba3 history`
- `git submodule status` → `-a801443ed1478e957613802e28fccf9d50172ba3 docs/history`(`-` 仅为本仓尚未 `submodule init` 的注册前缀,检出内容与 sha 正确)
- `git -C docs/history status` clean;`pnpm check:docs` → `{"ok":true,"documents":292,"references":1163}`
- `node --test scripts/check-docs.test.mjs` → 8/8 pass

commit:`ea913df0` `docs(history): 收敛 docs/history 为 mosaic-doc 子模块 gitlink(F1)`,已 push origin main。

zh-originals 归档约定(1.3):归档路径为 docs/history/ 下的 zh-originals 目录,按原路径成文(如 docs/history/zh-originals/STORAGE.md),只增不改;在 mosaic-doc 子模块内提交并推送后,主仓更新 gitlink。

## 批次记录

### B1 README 双语落位 + 语言政策(2026-11-07)

改动:`git mv README.zh-CN.md zh-CN/README.md`(三节结构与 `#开发入口` 锚点保留,33 条相对链接随目录深度重算为 `../` 前缀,语言切换行双向指向 `../README.md` / `zh-CN/README.md`);英文 README 两处入链改 `zh-CN/README.md#开发入口`;`scripts/check-docs.mjs:8` roots 清单改 `zh-CN/README.md`;docs/DOCUMENTATION.md 语言策略改为终态(英文为全部公开文档规范语言、zh-CN/ 承载中文导览、内部中文文档列清单、废除"逐步补充英文"临时态);docs/public-build/EXECUTION_PLAN.md 入链路径同步(仅改路径,未改写中文正文)。

同批落盘的相关入链修复(同文件、为保持工作树全绿而随本批提交,归属见括注):README.md 与 zh-CN/README.md 对 mosaic-site 的锚点引用改为 `#configuration-and-startup`(B4 任务 5.6)、zh-CN 对 docs/ENVIRONMENT 的锚点改为 `#local-startup`(B3 锚点改名的入链)。docs/README.md、docs/DOCUMENTATION.md、docs/ENVIRONMENT.md、examples/infra-demo/README.md、CLAUDE.md 的入链路径修复随各自批次(B2/B3/B4)提交,避免混批。

验收(实际输出):`pnpm check:docs` → `{"ok":true,"documents":295,"references":1174}`;`node --test scripts/check-docs.test.mjs` → 8/8 pass;`git diff --check` → clean;`rg -n 'README\.zh-CN' -g '!docs/history/**' -g '!openspec/**'` → 零命中(仅 openspec 变更文档内为引用性提及,按 KEEP-ZH 不改)。中文残留:zh-CN/README.md 按白名单保留;README.md 保留 "简体中文" 语言名与 `#开发入口` 被引用锚点(计 12 个 CJK 字符,属白名单)。

### B2 门面与全局文档(2026-11-07)

改动(7 篇英文重构):ARCHITECTURE.md(9 节深读版,拓扑图标签全英文,L0/L1/L2 术语与依赖方向对齐 README,互指 README 手绘图与 GLOSSARY)、ROADMAP.md、TASKS.md(精简为未完成与延期索引,状态按现有证据改写为英文)、docs/README.md(按任务动线重排六个 Start-here 表 + 参考清单,内部中文文档链接标 `(Chinese)`)、docs/DOCUMENTATION.md(分工表/归档规则/对外质量/检查命令全英文,含语言策略终态与 D2 的"ROADMAP/TASKS 此后英文维护")。AGENTS.md 三节与 CLAUDE.md 全文为用户侧(Pro 会话)撰写、经本任务树落盘,本任务未改其内容;AGENTS.md 的 birdview 托管块逐字未动(diff 起于托管块之后),CLAUDE.md 的 `zh-CN/README.md#开发入口` 入链已在其中。

中文残留(白名单内):ARCHITECTURE.md 0;docs/DOCUMENTATION.md 0;AGENTS.md 5(仅 birdview 托管块内示例"改前先看图",按逐字保留规则);CLAUDE.md 16(仅 `#开发入口` 与指向 KEEP-ZH 文档的被引用锚点);ROADMAP.md 12、TASKS.md 25、docs/README.md 16(均为指向 KEEP-ZH 中文文档的锚点)。

锚点重命名的入链修复:docs/NAMING.md 英文化后 `#后续顺序与验收` → `#follow-up-order-and-acceptance`(TASKS.md 同批改)。事实抽查:ARCHITECTURE 端口/平面/装饰器名与 optimus-api 源码一致;TASKS 各变更的完成/延期口径沿用原证据链接未放大。

验收(实际输出):`pnpm check:docs` → ok:true;`node --test scripts/check-docs.test.mjs` → 8/8;`git diff --check` → clean。

### B3 运维与部署(2026-11-07)

改动:12 篇英文重构 — docs/SELF_HOSTING.md、deploy/README.md、docs/ENVIRONMENT.md、docs/STORAGE.md、docs/CACHE.md、docs/INFRASTRUCTURE.md、docs/PORT_ALLOCATION.md、docs/DEPLOY_MANIFEST.md、docs/DEPLOY_DELIVERY.md、docs/RELEASING.md、docs/SECURITY_MODEL.md、docs/SECURITY_FOR_CUSTOMERS.md;中文残留检查 12/12 = 0。另:KEEP-ZH 文件 packages/optimus-api/src/system/database-backup/README.md 只改入链锚点(SELF_HOSTING 英文化后 `#5-持久化停止与恢复边界` → `#persistence-stop-and-recovery`),正文未改写;zh-CN/README.md 指 docs/ENVIRONMENT 的锚点入链随 B1 落盘。

文档-代码漂移修正(以代码为准):deploy/README 补齐 stack.sh 真实子命令(up 默认/build/status/logs/restart/down/doctor/env)与 probe.mjs 的 `--level p0|p1|p2`、`--base/--admin/--portal`、`MOSAIC_PROBE_*`;删除机器私有同步示例(私有 workspace 路径与个人 host,红线);SELF_HOSTING 的 8 个秘密 key 名对 `.env.cms.example`、卷/端口/健康检查对 docker-compose.cms.yml;PORT_ALLOCATION 删除已失效的一次性"破坏性迁移"叙述、曝光列对 config/port-allocation.json 与 docker-compose.prod.yml;ENVIRONMENT 删除不存在的 .codex/config.toml 行、Node/pnpm 下限对 engines;DEPLOY_MANIFEST 字段与正则对 manifest.ts / manifest-diff.ts;STORAGE/CACHE/SELF_HOSTING 移除已停服 Zeabur 内容(B6 归档)与中文锚点片段;默认组合口径(SQLite/local/memory + 数据库认证状态、Redis 可选、不静默降级)与 README/CLAUDE.md 对齐。

验收(实际输出):`pnpm check:docs` → ok:true;`node --test scripts/check-docs.test.mjs` → 8/8;`git diff --check` → clean;12 篇 perl CJK 计数全 0。

### B4 开发扩展、示例、包与 Skill(2026-11-07)

改动:开发扩展 7 篇(APPLICATIONS、DEVELOPER_KIT、SDK、GATEWAY_SCOPE_ROUTING、THIRD_PARTY_ONBOARDING、NAMING、BRAND)+ 应用开发 Skill(正文重写、frontmatter 保留)+ examples 4 篇 + 活跃包 README 17 篇(mosaic-admin/mosaic-site/optimus-next/shell/admin-embed/client-sdk/server-sdk/auth-ui/permission/platform-client/platform-permissions/common/order/marketing/partner/optimus-cli + brand/design/mosaic-retained-variants 说明段)。中文残留:除 packages/client-sdk 的 JSON 示例界面文案"搜索文章…"(界面文案原文,白名单)外全部 0;NAMING/BRAND 的命名与品牌事实逐条保留,只换语言。

锚点与入链:mosaic-site 锚点 `#配置与启动` → `#configuration-and-startup`(README.md、zh-CN/README.md 两处引用随 B1 落盘);THIRD_PARTY_ONBOARDING `#三密钥怎么给` → `#how-the-keys-are-delivered`(examples/mosaic-notes 同批改);NAMING `#后续顺序与验收` → `#follow-up-order-and-acceptance`(TASKS 同批改)。F4 的 "(简体中文)" 残留已随 README 收口。

CHECK-ONLY 校对:已英文的 README/GLOSSARY/CONTRIBUTING/SECURITY/CHANGELOG/THIRD_PARTY_NOTICES/.impeccable、auth-sdk 与 client-sdk 等包 README、examples/mosaic-notes、mosaic-site docs/AUTH_USAGE 与 oss README、content/mosaic-blog、mosaic-admin AGENTS/CLAUDE/UI/vendor 逐项检查;其中 mosaic-notes 的一处锚点在本批修复,oss README 的中文注记与 client-sdk 界面文案留待 B6 全仓扫描时处置(前者返修、后者按界面文案白名单保留),其余无需改动。

文档-代码漂移修正(以代码为准,子代理逐项对源码核对):APPLICATIONS 的 Gateway 状态字段(`configured` → 逐平面 `routed`)与诊断并发/超时参数;DEVELOPER_KIT 环境变量命名(`MOSAIC_<SCOPE>_*`)与 kit 包清单(实际 9 个、无 platform-client);platform-permissions 权限示例与计数(20 资源/34 derived)及脚本名(`pnpm check:perm-sync`);common 的导出与消费方说明;platform-client 新增 user-profile 能力;mosaic-admin 缺失的 /secrets、/deploy-targets、/deployments、/deploy-health 权限路由与 ALTCHA 阈值;shell/admin-embed/server-sdk/optimus-cli 的路由、协议串与退出码;删除旧稿里指向内部过程文档的段落。

验收(实际输出):`pnpm check:docs` → ok:true;`node --test scripts/check-docs.test.mjs` → 8/8;`git diff --check` → clean;perl CJK 计数除上述白名单外全 0。

### B5 能力、认证与权限(2026-11-07)

改动:内容/能力 5 篇(CONTENT、MEDIA、SITE_CONFIGURATION、TRANSLATIONS、ADMIN_LOGIN)+ AUTH 簇 15 篇 + optimus-api 源码旁 2 篇(guards README、INITIALIZATION_GUARD)+ 新建 docs/PERMISSIONS.md 与 docs/PERMISSION_MODEL.md(PERMISSION_GUIDE.html / PERMISSION_MODEL.html 的英文精编转写)。中文残留:22 篇全部 0。

F6 合并去重:AUTH_ARCHITECTURE 的"三种登录模式"整节(含流程图)折叠为三行表并指向 AUTH_LOGIN_MODES_DESIGN;AUTH_TWO_PROVIDER_LOGIN_FLOWS 改写为场景走查、判定函数与表归 RCAM;AUTH_RCAM_MODEL 删除实现/待办状态段(状态只留在 ARCHITECTURE 的能力矩阵与验收边界);AUTH_BETTER_AUTH_MANAGEMENT 剔除交付记录与过期待办,只留当前态配置。统一口径:内置账号密码为默认,Better Auth 为可选独立供应商服务,平台身份模型归 Core。

文档-代码漂移修正(以代码为准):Core 全局前缀 `/api`(旧稿写 `/auth/…`)、`:realm` → `:realmKey`;providerPanels.register 只存在于旧 optimus-ui → 改写为 mosaic-admin 的 ProviderFields/sourcePublicFields/manifest.admin.panelKey 真实路径;Supabase 面板的 callback/URL Configuration 说法不存在 → 改为 redirects.ensure-platform-callback;Apple client secret 有效期 24h;identifierFirst 仅参考站点启用;googleOnboardingAdapter 已导出但未注册(后台目录无直连 Google);guards README 的鉴权模式由三种改四种、`@AnonymousAuth()` 需显式 external/internal、权限码为 namespace:resource:action、`PERM_ROUTER_WHITELIST` 实为配置键 `perm.router.whitelist`、删除不存在的 CASL 短路说法,并统一"权限在目标服务执行、Gateway 只做认证与平面准入"的口径(与 README/request-flow.svg 一致);ADMIN_LOGIN 的邀请有效期上限、恢复会话 900s、ALTCHA 与限流参数对源码;PERMISSIONS/PERMISSION_MODEL 用当前 mosaic-admin 流程与 `perm-snapshot`/`perm:audit` 命令替换冻结的角色计数与旧后台 UI 描述,品牌名改 Mosaic Base。无法核实的断言(2 MiB diff 预览上限等)按删除处理,未执行的云授权/投递/跨供应商对照一律标注为未验证。

验收(实际输出):`pnpm check:docs` → ok:true;`node --test scripts/check-docs.test.mjs` → 8/8;`git diff --check` → clean;22 篇 perl CJK 计数全 0。

### B6 归档与收尾(2026-11-07)

**归档(mosaic-doc 子模块 commit `e3a34ba`,已 push origin/main)**

- `docs/history/zh-originals/`:70 篇 EN-REBUILD 中文原稿,按主仓原路径成文(根目录、docs/、examples/、packages/、.agents/skills/ 各级路径完整保留),只增不改。内容取自主仓基线 `git show`(8aa3f1e/ea913df 的已提交版本),CLAUDE.md 与 AGENTS.md 两篇经 `git show ea913df:` 逐字比对一致。
- 冻结/被取代素材整篇迁入(迁移前路径 docs/ZEABUR.md、docs/ARCHITECTURE.html、docs/PERMISSION_GUIDE.html、docs/PERMISSION_MODEL.html,现位于 docs/history/ 下同名文件):`docs/history/ZEABUR.md`、`docs/history/ARCHITECTURE.html`(F2 旧品牌图页)、`docs/history/PERMISSION_GUIDE.html`、`docs/history/PERMISSION_MODEL.html`(转 MD 后归档原件)——主仓 `git rm`,子模块新增,原版本语义不变。

**主仓入链改指(KEEP-ZH 文档仅改路径,正文未改写)**:README.md(ZEABUR → docs/history)、docs/README.md(ZEABUR、ARCHITECTURE.html)、ARCHITECTURE.md(拓扑图)、zh-CN/README.md、docs/public-build/EXECUTION_PLAN.md、docs/public-build/ITERATION_DIRECTION_20261021.md(反引号路径)、docs/public-build/tasks/04-admin-workspace.md(PERMISSION_MODEL → 新 MD)、packages/permission/README.md(PERMISSION_MODEL → 新 MD)。docs/PERMISSIONS.md 与 docs/PERMISSION_MODEL.md 已在 B5 建立并被导航引用。

**7.4 语言说明收口**:英文 README 的文档地图段改为终态表述(全部公开文档以英文维护,中文 README 为导览并深链英文正文,内部规划文档保留中文并标 (Chinese)),删除 "deep reference docs … being translated progressively"。

**7.3 全仓中文残留扫描**(git ls-files 的 .md/.html,白名单外):见下"白名单与例外"。超白名单返修 3 处:packages/optimus-cli/GOOGLE_SETUP.md(扫描新发现,处置表未列,按 7.3 返修为英文)、packages/mosaic-site/src/components/oss/README.md(CHECK-ONLY 文件内的中文注记英文化)、docs/GLOSSARY.md 标题 `# Glossary · 术语表` → `# Glossary`(全仓无入链,已 rg 确认)。

**KEEP-ZH 白名单确认(未翻译、未改写)**:docs/public-build/**、docs/PUBLIC_BUILD_REQUIREMENTS.md、docs/PLATFORM_CAPABILITY_REQUIREMENTS.md、docs/AUTH_ACCEPTANCE.md、packages/optimus-ui/**、marketing/partner/order 的 src/business 与遗留说明、packages/optimus-api 的保留模块与 test/README、packages/brand/design/**、openspec/changes|specs 全部;zh-CN/README.md 保留为中文导览。仅有的例外是必要的入链/锚点路径修正(EXECUTION_PLAN、ITERATION_DIRECTION_20261021、04-admin-workspace、database-backup README 等),均为单点路径/锚点替换,正文未改写。

**中文残留白名单外的例外(记录口径)**:被引用锚点必须保持不变(TASKS 18、docs/README 16、ROADMAP 12、README 12 个 CJK,全部是链接进 KEEP-ZH 中文标题的锚点,README 另含语言名"简体中文");界面文案原文(static/loading.html、auth-provider-better-auth-service/public/*.html、order/marketing/partner 的 admin-app 与 public/admin/index.html);代码值示例(packages/client-sdk/README.md 的 JSON 示例"搜索文章…");AGENTS.md birdview 托管块内示例"改前先看图"(逐字保留,红线)。

**批次 commit 清单(主仓 main)**:ea913df0 docs(history) B0/F1 → 4fbf2d91 docs(i18n) B1 → f4eb37b4 docs(en) B2 → 954e1071 docs(en) B3 → e73153de docs(en) B4 → ef8f0c1a docs(en) B5 → 本批 B6。子模块 mosaic-doc:a801443 → e3a34ba。全部 push origin main,无 force push,未动其他分支。

**未做事项与剩余风险**:

1. packages/permission/src/index.ts 第 14 行源码注释仍指向 docs/PERMISSION_MODEL.html(已归档)。"代码零改动"红线内不改,建议后续随手更新注释。
2. 本变更按批次分批提交与 push,中间 push 时其提交树尚未包含后续批次文件,文档 CI 对该次 push 的结果不代表终态;终态见下方终验。
3. Quick start 的 clone URL 文档写 `Morphicai/morphixai-cms.git`(README、zh-CN 与界面文案一致),本机 remote 为 `Morphicai/mosica-base.git`(更名重定向);两者未认证均不可访问,无法判定权威值,按"文档内部一致"保持现状未改。
4. 处置表列出的 `packages/brand/README.md` 在仓库中不存在,未创建(仅 design/mosaic-retained-variants/README.md 存在并已处理)。
5. design 处置表未覆盖 packages/optimus-cli/GOOGLE_SETUP.md 与 mosaic-site oss README,按任务 7.3"超白名单即返修"处理,超出原表范围,记录在案。
6. 中文原稿归档按 design 允许的"B6 一次性入库"执行(3.8/4.5/5.8/6.5 同口径),未逐批入库。

**终验(2026-11-07,范围=本变更全部改动 + 子模块 gitlink,实际命令输出)**:

- `pnpm check:docs` → `{"ok":true,"documents":291,"references":1121}`
- `node --test scripts/check-docs.test.mjs` → tests 8 / pass 8 / fail 0
- `pnpm check:packages` → `{"ok":true,"packages":38,"unnamedMetadata":1}`
- `openspec validate --specs --strict` → `Totals: 89 passed, 0 failed (89 items)`
- `git diff --check` → clean
- 全仓 CJK 扫描(git ls-files 的 .md/.html,白名单外)→ 12 个文件,全部落在已记录的例外类别:界面文案原文 7 个(static/loading.html、auth-provider-better-auth-service/public/*.html、order/marketing/partner 的 admin-app 与 public/admin/index.html)、指向 KEEP-ZH 中文标题的被引用锚点 4 个(TASKS.md 18、docs/README.md 16、ROADMAP.md 12、README.md 12,README 另含语言名"简体中文")、代码值示例 1 个(packages/client-sdk/README.md 的 JSON 界面文案)。超白名单的 GOOGLE_SETUP.md、oss README、GLOSSARY 标题已返修为 0。

**批次验收汇总(每批提交前均复跑 check:docs / check-docs.test / git diff --check,并跑该批文件的 perl CJK 计数)**:B0 `ea913df0`(check:docs 由 F1 单点失败转 `ok:true,292/1163`)、B1 `4fbf2d91`(295/1174)、B2 `f4eb37b4`、B3 `954e1071`、B4 `e73153de`、B5 `ef8f0c1a`、B6 本批;子模块 mosaic-doc `a801443 → e3a34ba`。全部 push origin main,无 force push,未动 CI、密钥、remote 与 ~/.hermes 配置。


