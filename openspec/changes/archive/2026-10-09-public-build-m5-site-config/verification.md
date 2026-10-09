# Verification: M5 站点配置界面

日期：2026-10-09（UTC+8）。范围：`mosaic-admin` 的 `/site` 页面、`server-api.ts` 的 site 读写、`core.ts` 的 site adapter；Portal 首页/SEO 即时生效。

## 一、实现摘要

- **契约** `lib/contracts.ts`：`SiteConfig`（含 `copy` 语言映射）、`LocalizedCopy`（name/description/home/navigation/footer/seo）、`ResolvedSiteConfig`（公开形状）。
- **Core 适配** `lib/core.ts`：`siteGet`（读存储形状）、`siteUpdate`（整体写入，同步后端 parseSiteConfig + 公开媒体校验）、`siteResolved`（公开形状按语言）。
- **BFF** `lib/server-api.ts`：`site` GET（`platform:document:read`）、`site` PUT（`platform:document:write`）。
- **页面** `app/(workspace)/site/page.tsx` + `components/site-config-form.tsx`：6 个 section（品牌 / 首页 / 导航 / 页脚 / SEO / 语言），顶部导航切换；按语言 Tab 编辑 copy；Logo/首页图从 MediaPicker 选择；危险地址在服务端拒绝；保存后 Portal 立即就用新配置。

## 二、跨发现的关键修复（与 M5 同级重要）

| 问题 | 修复 |
|---|---|
| 站点配置页面误以为全新——实际 SiteService **已有完整校验**（`logoUrl`/`seo.imageUrl`/`copy.home.imageUrl` 必须是已登记的公开媒体；`copy[defaultLanguage]` 必须存在） | 表单只让用户从 MediaPicker 选择已上传公开媒体，不要求手写 URL |
| Portal 数据接线时首页已经用 site copy；改站点配置需保持同一份数据 | 完全复用 site-contract 的存储形状，不重新造 shape |

## 三、检查结果

| 检查 | 结果 |
|---|---|
| `mosaic-admin` typecheck + build | 通过 |
| 登录 | `{"ok":true}`，HttpOnly session |
| 读站点配置 | `publicUrl: http://localhost:8086, logoUrl: , defaultLanguage: zh-CN, enabledLanguages: ['zh-CN','en-US'], copy: {zh-CN, en-US}`（Portal 数据接线时已在用） |
| **修改 zh-CN 首页标题** `"想法值得一个归宿。" → "以语言为中心的可自部署平台"` + SEO 标题 `"Mosaic Base — 可自部署应用平台"` | PUT 200，回读 title/seo.title 已生效 |
| 浏览器闭环：登录 → 站点页 → 首页 Tab → 改主标题 → 保存 → Portal 首页即时用新标题 | 全绿（`m5-01..04.png`） |
| **Portal 首页生效**（截图 m5-04）："以语言为中心的可自部署平台" 已替换原标题 | ✅ |

## 四、尚未完成 / 由后续批次决定

- **站点页面的公开预览（按语言）**：保存后 Portal 首页立即用新 copy（已验证），但只有保存 total 时才更新所有 open tabs。不在本变更。
- **文档编辑器（旧 v1 文案管理）**：不搬，已按决定的 vision 改站点配置范围内的文档管理。旧后台的"官网编辑器"（试 visual editor）已在 Portal 数据接线时说过弃用，不搬。
- **多语言 URL 输入格式验证**（如禁止 `javascript:` / 仅允许相对/完整 http 地址）写入：Service 已拒绝危险地址，错误会原样透传到前端表单下方。
- **默认语言下 copy 缺失时 Portal 的回退语义**（`copyMissing` 逻辑）已由 Portal 数据接线覆盖，不在本变更重复验证。
- **按语言授权的 copy 编辑**（当前 `platform:document:write` 就能写全部语言）作为独立多租户化的问题，由 T08 以后讨论。

## 五、验证快照

[站点页](m5-01-site.png) · [首页 Tab（中文）](m5-02-home.png) · [保存后](m5-03-saved.png) · [Portal 首页生效](m5-04-portal.png)
