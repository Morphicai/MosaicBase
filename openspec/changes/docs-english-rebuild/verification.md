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


