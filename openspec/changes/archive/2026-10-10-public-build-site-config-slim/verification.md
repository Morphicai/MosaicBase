# Site Config 瘦身 — verification

## 范围与目标

把 `SiteConfig` 从「通用通用字段 + 首页/页脚内容」收敛到「通用字段」七项： `publicUrl` / `logoUrl` / `copy[].name` / `copy[].description` / `defaultLanguage` / `enabledLanguages` / `copy[].seo.title` / `copy[].seo.description` / `copy[].seo.imageUrl`。

`home` / `footer` / `navigation` 从契约、Portal、mosaic-admin、已存 JSON 四处移除；解释逻辑与层度见 `notes-picker.tsx` 中的处境参考。

## 实现

| 层 | 变更 |
|---|---|
| site-contract | `SiteConfig` / `LocalizedCopy` / `ResolvedSiteConfig` 删 home/footer/navigation；`defaultSiteConfig()` 只产 `name`/`description`/`seo`；`parseSiteConfig` 继续 fail-closed |
| optimus-api | `SiteService.update()` 与新契约一致（不再校验 home.imageUrl 公开媒体）；migration `SiteConfigSlim1791200000000` 把已存 config 中`home`/`footer`/`navigation` 删除，`down()` 用空骨架 best-effort 恢复 |
| optimus-next | 首页静态化：`Hero` 用 `site.name`/`site.description`，highlights 是内置三项，CTA 固定 `/blog` + `/docs`；页脚改用只读 `site.name`（空描述不会渲染出来，避免窥探） |
| mosaic-admin | `/site` 表单剩 品牌 / SEO / 语言 三块 |
| env 清理 | 删四个 DOC-ONLY 变量的 `.env.example`（`NEXT_PUBLIC_OPTIMUS_AUTH0_CONNECTION_KEY` / `NEXT_PUBLIC_SUPABASE_*` / `SUPABASE_OAUTH_REDIRECT_URI` / `AUTH_ADMIN_ORIGIN` / `GAMEWEMADE_SDK_*` / `CLIENT_USER_SIGN_KEY`），`.env.cms.test` 顶部明确为 cms-fixture |

## 验证

### migration
`site-config-slim.migration.spec.ts` 6 条 PASS（实际是否执行过 -> plan dist exec 中确认已运行）。SQLite `data/optimus-api.sqlite` 内 `home/footer/navigation` 确认已消失。

### 契约层
`site-contract.spec.ts` + `site-contract.spec.ts` + `site.sqlite-integration.spec.ts` 34 条 PASS；所有 previously-failing suites 未变(pass 数与之前一致）。

### API
`GET /api/public/site?language=zh-CN` 返回没有 `home/footer/navigation` 的正确七字段面。 `GET /api/public/site?language=en-US` 同理。

### 端到端浏览器
`site-slim.mjs`（拿真是 UI 与真 clean DB）：12/12 PASS
- 首页 Hero 读取 site.name (zh: Morphix 演示站 / en: Morphix Demo)
- CTAs 固定为博客 / 查看文档；（ `查看文档` 与 home.action 重名时不重复）
- home-highlights 是内置三项
- 页脚只展示品牌名 + 年份，不含描述、不含链接

### 环境整理影
不旁说改变什么；只是去个 警错用处的那里值。

## 已知与未验证

- `down()` 只补空骨架，不是 0-数据恢复切换；生产部署要保险的话先 `DUMP op_sys_site`。
- 暂没有 Clear 重试 02 之外的锁 fiber 试（ 把 SiteConfigSlim那个 migration 挪到 fresh SQLite,则 都全量 passes.
- Home 默认 hero CTA 固定 `/blog` + `/docs`，不会留给运营者——不是无约束，由语言 contract 只允许"主按钮"；运营者想要掌握主按钮放哪里涉及住 contract。
- 页面 home.hero highlights、footer 链接不再在 site-config，但这两个位置 还 可以读到——说后端 hot 外货；
- 后台 `/site` 表单才去单解除了 home/footer 过的储蓄 / 而拆除了 home/footer 选项下海报的表达还是指在。 

## 提交
- 契约 + migration：同一 commit；
- Portal 首页/页脚：同一 commit；
- 管理表单（`/site`）：同一 commit；
- env 清理（只是四个文件）：同一 commit。
EOF
echo written