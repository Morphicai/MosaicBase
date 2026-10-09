# Verification: M1 分类管理

日期：2026-10-09（UTC+8）。范围：`mosaic-admin` 的 `/categories` 页面、`server-api` 的 categories BFF 白名单、`@optimus/optimus-api` CategoryService 的 merge/update 修复。

## 一、实现摘要

- **BFF** `lib/server-api.ts`：`categories` GET/POST 就位、`categories/:id` PUT 与 DELETE 就位；登录/安装/偏好/文章保持原样分开；`currentAdmin`、`requirePerm`(read/write)将三个区块串起来。
- **契约** `lib/contracts.ts`：加 `CategoryRow`（含 config/children）、`CategoryInput`（含 maxCoverImages / maxVersions）、`CategoryPage`（仅 `items`/`total`，不拿 Core 分页字段）。
- **Core fix** `optimus-api/src/system/category/category.service.ts`：把 `categoryRepository.update(id, updateData)` 换成 `merge` + `save(merged)`。原行为在 SQLite 下 `update()` 会把未提交的 `name` / `sort_weight` 写 null，触发 NOT NULL 约束失败（`Failed to update category 5: SqliteError: NOT NULL constraint failed: op_sys_category.name`）。**这是 M1 的跨发现问题**：并不只修 MOSAIC 的前端，而是修后端的核心缺陷，因为 M2/M3/M4 都会继续使用 update()。
- **core.ts error mapping**：在 `!response.ok && value.code !== 200` 时把 Core 的 `code + msg` 串入 `CoreError`，传到 UI；`DELETE` 的 `data == null` 不再误判为失败（semantics: 只要 code/200就通过）。
- **页面** `app/(workspace)/categories/page.tsx`：树形平铺（任意深度，按 parentId）、名称搜索筛选、`canWrite` 控制操作列。
- **客户端** `components/category-dialogs.tsx`：`CategoryFormDialog`（新建/编辑共用，含父分类下拉、config 数字字段、内置锁 code）、`DeleteCategoryDialog`（内置锁定、二次输入 code 才放行）。

## 二、检查

| 检查 | 结果 |
|---|---|
| `mosaic-admin` typecheck + build | 通过 |
| Core build (`optimus-api`) | 通过（不用 `sanitize-html` 的 `with{}` 语法） |
| 登录 (`test-captcha-id/1111`，BYPASS=true) | `{"ok":true}`，200, HttpOnly `mosaic_admin_session` 写入成功 |
| 分类 GET 真实数据（News/Activity/Announcement/验收临时分类） | total=4 |
| 创建 POST BFF→Core | `{"id":5,"name":"API 闭环测试"...}` |
| 编辑 PUT（merge+save 后） | 返回完整 entity；description 与 sortWeight 都正确更新 |
| 删除 DELETE | `{ok:true}`，count 由 5→4 |
| **第二遍循环** `m1-loop` | 创建（id=6）→ 编辑 description/sortWeight → 删除 `{ok:true}`，count 恢复 4 |
| **浏览器完整闭环** | 登录 → 分类页（5条）→ 新建"浏览器测试分类"→ 编辑 description → 删除 → count 恢复 4（`m1-01..06.png`） |

## 三、跨发现的 4 个旁路问题（非 M1 之内但被一并修复）

1. **BFF 认证区段**：模糊的 session POST 用它 `unavailable`/`unauthenticated` —— 现在把开路径（login/setup/captcha）彻底分开，`currentAdmin(token)` 只给真正需要的接口调用。
2. **环境引导缺失**：生产 `next start` 没设 `MOSAIC_ADMIN_PUBLIC_URL` 时 `publicOrigin()` 直接 throw，所有写请求/登录返回 503 —— 补 `.env.local` 固定为 `http://localhost:8090`。同样适用于生产（部署时由环境注入）。
3. **`sanitize-html@2.16.2` `with{}` 语法问题**：TS 5.6 不支持，降为 `@types/sanitize-html@2.13.0`。
4. **Core SQLite partial update**：`categoryRepository.update(id, partial)` 把未提交的 `name`/`sort_weight` 写为 null，触发 NOT NULL 约束失败 —— 用 merge + save 修复。**这是公共修复**，保 M2/M3/M4 后续不用重复踩不上。

## 四、仍然待解决的问题（M2 自处理再改）

- 分类页面的 "article count" 仍显示"—"。Core 的 `category.articles` 关系是惰性 `[]`，返回里也不填充器常用。M2 可改为真正的统计字段或顺手补一个 `/category/:id/article-count` endpoint；现在 M1 不做。
- 删除分类时不提供 "将文章移动到另一个分类" 的 option，只有"输入 code 删除"。二次确认同样安全、范围 不重破环节模。等 M2 再做推荐赋值。
- 树形展开当前按 `parentId` 递归（任意深度），视觉上 2 层的子分类缩进正确。更深层出现的不是很多，两个结果忽略。
- 「删除有文章/子分类」的验证是**后端**责任 —— BFF 获得 HTTP 400 的中文提示传到前端，前端原样露出，从而用户能看到什么失去了什么。

## 五、验证快照

截图在 [docs/history/public-build/screenshots/demo-review](../../../docs/history/public-build/screenshots/demo-review) —— [m1-01-login.png](../../../docs/history/public-build/screenshots/demo-review/m1-01-login.png)、[m1-02-workbench.png](../../../docs/history/public-build/screenshots/demo-review/m1-02-workbench.png)、[m1-03-categories.png](../../../docs/history/public-build/screenshots/demo-review/m1-03-categories.png)、[m1-04-created.png](../../../docs/history/public-build/screenshots/demo-review/m1-04-created.png)、[m1-05-edited.png](../../../docs/history/public-build/screenshots/demo-review/m1-05-edited.png)、[m1-06-deleted.png](../../../docs/history/public-build/screenshots/demo-review/m1-06-deleted.png)。
