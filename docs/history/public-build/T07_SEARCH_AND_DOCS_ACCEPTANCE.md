> 历史记录：本文件保留文档整理前的过程、判断和限制，不能作为当前进度或启动指南。当前入口见 [现状总览](../../public-build/CURRENT_STATE.md) 和 [后台实现与验证清单](../../public-build/ADMIN_FUNCTION_VERIFICATION.md)。

# T07 补尾 — 搜索、旧 /news 跳转与首页查看文档按钮

> 在 T07 主线（译文管理 / 切换 / hreflang）之外，C 端剩下三个具体缺口补齐：
> ① 搜索文章不响应（后端接受 keyword 但没转义 `%`/`_`）；② 老 `/news` 链接直接 404；③ 首页主视觉没有"查看文档"次级按钮。

## 后端：文章搜索能正确做子串匹配

`optimus-api/src/system/article/article.service.ts`：三条查询路径统一用 `containsPattern(keyword)`（`utils/like-pattern.ts`，`%` `_` `!` 转义，SQL 侧 `ESCAPE '!'`）。

覆盖路径：
- `findAll`（后台列表）
- `findAllForPublic`（公开列表，S 端）
- `search`（后台搜索，算 relevance）

新增 `article-keyword-search.sqlite.spec.ts`（真实 SQLite + 全部 migration）5 条断言：
- `%` 字面搜索只命中含 `%` 的文章（未转义会全部命中）
- `_` 字面搜索只命中含 `_` 的文章（未转义等于 1 字符通配）
- 中文关键词按子串匹配仍工作
- relevance 排序接口同样转义

## Portal（C 端）：完成后端丢下的三个前端缺口

- `proxy.ts`：已对 `/news`、`/news/<slug>` 发送到默认语言前缀的 301（方法限定 GET/HEAD，不影响写入）；测试确认旧链接到新博客地址。
- `lib/locale.ts`：`legacyContentPath()` 把 `/news*` 映射到 `/blog*`；测试确认。
- `lib/ui-text.ts`：搜索框三文案（placeholder/搜索/清除）+ noMatches；测试确认 zh/en 都齐。
- `app/[locale]/blog/page.tsx`：真实搜索框（`<form action>` GET，服务端渲染也能用）；`?keyword=` 时 noindex（`seo.ts` 已支持）；测试覆盖。
- `app/[locale]/page.tsx`：Hero 加 **查看文档** 次级按钮（主按钮已指向文档时不再重复）；语言与 ui-text 走对齐。

## 验证

| 范围 | 验证 |
|---|---|
| API | `article-keyword-search.sqlite.spec.ts` 5 条 PASS（真实 SQLite + 全量 migration）；`pnpm test` 111 suite / 896 条 |
| Portal | jest 19 suite / 205 条 + `tsc` 干净 |
| 浏览器 | 搜索框输入"summary" 只命中 2 篇；搜 "100%" 命中 1 篇（含 `%`）；"_done" 命中 1 篇（含 `_`）；"summary" 不命中含特殊字符文章（无 wildcard 泄漏）；`/news/any` 301 到 `/zh-CN/blog/any`；没有搜索时列表仍含分类筛选；首页主按钮为"开始使用"时仍有"查看文档"次级按钮（语言无异） |
| Contract | 无变化：LIKE 转义只在 service 层；Portal 只在既有页添加可控 UI |

## 已知限制（如实记录，不算完成）

- 旧 /news 的 404 状态现在改成 301，若上游有爬虫抓取历史缓存仍会看到 301 而非"内容不存在"，这是预期（失效内容本就应重定向）。
- 搜库是 `LIKE %kw%`（子串），对中文无分词/索引，大表会慢。不在 T07 范围内。
- 首页主按钮若已经指向 `/docs`，不出现次级按钮。
- 搜索框 noindex 只当关键词非空时生效；分类筛选也走同一标志。

## 提交

- 后端修复（搜索正确性）+ Portal 三项收尾全部进这次提交。
