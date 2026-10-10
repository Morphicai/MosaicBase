# Tasks：M06 媒体库补欠（缩略图 + 公开访问 + 中文文件名）

> 续 M3 的收尾。修掉截图反应出的 3 个真实问题，**不偷懒**。

## 1. 后端（Core）— Local storage provider
- [x] 图片文件（`image/*`）于 `business=admin-media` 上传时生成缩略图：`sharp` 出 256×256 cover JPEG，落盘 `<fileKey>.__thumb.jpg`，主记录的 `thumbnail_url` 填 public URL
- [x] sharp 依赖：`sharp@^0.34.5` 入 `packages/optimus-api/package.json`，lockfile 手工补 importer（按 CLAUDE.md `pnpm install` **不在 root 跑**）
- [x] 非 image 或 `business ≠ admin-media` 不上缩略图（向后兼容）
- [x] sharp 失败仅 `log.warn`，主上传不阻塞

## 2. 后端 — 公开读
- [x] BFF 上传统一补 `accessType=public`（`server-api.ts` `media/upload`）
- [x] `file-proxy.controller.ts`：缩略图键 `**\.__thumb.jp(e)g` 读来原主记录（不单独登记）→ 公开 OSS 记录的 thumbnail_url 可访问
- [x] local provider 走 `storage.downloadFile` 直读文件系统，不走 HTTP 拉自身（修原 `connect ECONNREFUSED`：generate 的临时 URL 是 `/api/proxy/file/...` 裸路径，axios 需要 absolute origin）

## 3. 后端 — multipart 中文文件名
- [x] `oss.controller.ts` 新增 `normalizeMulterFilename`：仅当原含 UTF-8 lead byte（U+00C0–U+00F4）后续 continuation byte（U+0080–U+00BF）时按 latin1→utf8 修；ASCII 不动；真 latin1 `café.png` 保留
- [x] 自测后再上纷纷要求，不再限失错

## 3b. BFF 公开文件代理（浏览器验收时发现的缺口）
- [x] `<img src="/api/proxy/file/...">` 请求的是 mosaic-admin 自己的源（8090），不是 Core（8084），只验 Core 会得到"curl 通过、浏览器破图"的假阳性
- [x] `server-api.ts` 在鉴权之前放行 `GET /api/proxy/file/*`，`core.ts` 的 `publicFile()` 转发给 Core；是否公开由 Core 的 accessType 判定，BFF 不放宽
- [x] 路径段白名单 `[A-Za-z0-9._-]`、最多 6 段、拒绝 `.`/`..`；私有/不存在 → 403，非法字符 → 400，写方法仍 401

## 4. 前端（mosaic-admin）
- [x] `media-picker.tsx` 新增 `MediaThumb`：优先 `item.thumbnailUrl`， fallback 到 `/api/proxy/file/...` 格式的 `item.url`；`loading="lazy"`；onError → 降级回占位 icon
- [x] 两片 grid 复用 `MediaThumb`（以前两份重复 JSX 合并）

## 5. 验证
- [x] `packages/optimus-api` tsc 零新错（第三方 fast-check / typeORM 既有）
- [x] `packages/mosaic-admin` tsc 零错
- [x] manual：POST `/files/upload` (PNG, admin-media, public) → `thumbnail_url` 非空
- [x] manual：匿名 `GET /api/proxy/file/<fileKey>` → 200 + 原图
- [x] manual：匿名 `GET /api/proxy/file/<fileKey>.__thumb.jpg` → 200 + 256×256 JPEG
- [x] manual：中文上传 normalize 不拦路，真 latin1（`café.png`）保留，带 continued-byte 的 mojibake 重新翻编
- [x] 真实浏览器（Playwright 无头 Chromium，真实登录页登录）：`/media` 新上传的 4 张图 `naturalWidth=256` 全部渲染；截图已看
- [x] 经 8090 的反例：`../` 穿越 401/403、`%2e%2e` 403、私有旧文件 403、不存在 403、含空格 400、POST/DELETE 401

## 未解决（如实记录，不算完成）
- [ ] 历史 4 条文件（M3 期间造的测试数据）：1 条私有→浏览器 403 破图，3 条无缩略图→占位图标；其中 1 条文件名在库里已是乱码
- [ ] 列表仍显示存储键名而非原始文件名：`op_sys_oss` 没有 `original_name` 列，中文名在 `buildKey` 里被替换为 `_`。要显示"百变AI助手logo.png"需要 migration + 展示改造
- [ ] 后台上传一律公开，无私有媒体选项

## 只修原面，未延展
- 不动 `file-metadata.service`——只读不增列
- 不增上传类型验证、不增最大书限制
- 不改 tile 命名、不降版 Node / sharp 版本
- 不补 historical thumbnail——历史 `thumbnail_url=""` 的薄文件会依然占位 icon（如需重新调用 uploadThumbnail 或者重上传）
