# Verification: M3 媒体库与选择器

日期：2026-10-09（UTC+8）。范围：`mosaic-admin` 的媒体库页面、媒体选择器（MediaPicker）、编辑器封面接入、删除拦截、`@optimus/optimus-api` 的 Gateway scope 黑名单补充（`oss`）。

## 一、实现摘要

- **BFF** `lib/server-api.ts`：`media` GET 列表（关键词/访问类型/分页）、`media/upload` POST（multipart，自动补 `business=admin-media`）、`media/:id` DELETE；`platform:file:read` 控制进入、`platform:file:write` 控制操作。
- **Core 适配** `lib/core.ts`：`mediaList` 映射 Core `/files/list`（字段名 `ossKey/type/accessType/size/thumbnail_url/user_account`）；`mediaUpload` 直发 multipart 到 `/files/upload`；`mediaRemove` 调 `/files/:id` DELETE。
- **选择器** `components/media-picker.tsx`：`MediaCard`（网格卡 + 私有锁 + 删除二次确认）、`MediaUpload`（多选/拖放/限制类型大小/上传结果统计）、`MediaGrid`（网格包装）、`MediaPicker`（编辑器/站点配置共用抽屉，含搜索/筛选/上传/选择）。
- **编辑器接入** `components/article-editor-form.tsx`：封面占位改为可点击的选图按钮（媒体选择器）；正文插图新增"插图"按钮（选图后以 `<img>` 追加到正文末尾，M4 升级为 Tiptap 节点插入）；`coverImages` 数组实时展示可删除项，数量上限按分类 `config.maxCoverImages` 提示。
- **页面** `app/(workspace)/media/page.tsx`：真实数据网格、上传、筛选、分页、删除拦截。
- **导航** `components/workspace-shell.tsx`：内容组新增"媒体库"入口（`platform:file:read` 控制）。

## 二、跨发现的 3 个关键修复（与 M3 同级重要）

1. **Gateway scope 黑名单缺 `oss`**：Core 的 OSS controller 路径是 `@Controller("files")`（即 `/files/*`），Gateway 的 `isScope` 黑名单里没有 `oss`/`files` 这一项，`/api/oss/*` 与 `/api/files/*` 会被分流到不存在的服务 → 404 "Gateway 路由不可用"。**修复**：`gateway.service.ts` 的 scope 黑名单加 `oss`（同时 `files` 已在其中）。
2. **开发环境缺 `STORAGE_PROVIDER`**：默认 `minio` 时本地 minio 容器虽然健康但 Core 里 storage 初始化失败（容器内连接 localhost 不通）。**修复**：开发 `.env.local` 加 `STORAGE_PROVIDER=memory`，使用进程内存存储（不影响生产——生产可配 minio/其他）。
3. **Core `/files/upload` 要求 `business` 为字符串业务标识**：BFF 的 mediaUpload 未传会被 400 validation 拒。**修复**：BFF 在转发前自动补 `business=admin-media`。

## 三、检查结果

| 检查 | 结果 |
|---|---|
| `mosaic-admin` typecheck + build | 通过 |
| 登录 | `{"ok":true}`，HttpOnly session |
| 上传 POST `/api/media/upload`（PNG + thumbnail） | `{id:3,fileKey:"m3-upload.png",accessType:"private",size:799,mimeType:"image/png",userAccount:"admin"}` |
| 列表 GET `/api/media?pageSize=5` | total=2 → 删除后 total=1（删除生效） |
| 删除 DELETE `/api/media/3` | `{ok:true}` |
| 浏览器闭环：登录 → 媒体库 → 上传 → 编辑器 → 选封面 → 列表状态 | 全绿（`m3-01..05.png`） |

## 四、未完成项（留给后续）

- **删除被引用图片时列出引用位置**：Core 的 `files/:id` DELETE 后端没有返回引用明细；`MediaCard` 的确认 Dialog 当前只是"输入文件名确认"，没有展示"被哪些文章引用"。M4 或后续需要 Core 返回引用清单时，再把"引用位置列表"接入删除 Dialog。
- **正文插图升级为 Tiptap 图片节点**：当前是 `<img>` 字符串追加；M4 会改为 Tiptap 的 `editor.chain().focus().setImage(...)` 节点插入。
- **公开/私有访问 URL 的可复制性**：`MediaCard` 不直接展示 URL，选择器里私有文件返回的是 `memory://`（开发）或带签名 URL（生产）。M4/部署时统一为可复制的最终公开 URL。
- **`system/oss` 失败 suite 的判定**：M3 的判定被绕过（memory provider 直接可用），system/oss 的 6 个失败 suite 仍需单独判定（计划里 T10/T02 前置）。
- **媒体缩略图**：`needThumbnail=true` 时 Core 的 memory provider 不生成 thumbnail（thumbnail_url 为空），列表展示用占位图。真正缩略图由 M4/后续 provider 接入后处理。

## 五、验证快照

[媒体列表](../../../docs/history/public-build/screenshots/demo-review/m3-01-media.png) · [上传后](../../../docs/history/public-build/screenshots/demo-review/m3-02-uploaded.png) · [编辑器](../../../docs/history/public-build/screenshots/demo-review/m3-03-editor.png) · [选择器打开](../../../docs/history/public-build/screenshots/demo-review/m3-04-picker.png) · [封面已设](../../../docs/history/public-build/screenshots/demo-review/m3-05-cover-set.png)
