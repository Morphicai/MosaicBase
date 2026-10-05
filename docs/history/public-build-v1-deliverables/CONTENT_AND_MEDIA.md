# 内容与媒体发布（v1 交付，已废弃）

> **状态：已被替代，仅作历史记录。** 本文描述 `optimus-admin` 的编辑工作流与
> 操作步骤，该界面**不在当前基线**。数据层（发布隔离、媒体边界）仍在，
> 但本文的操作路径已不适用。
>
> 仍然有效的需求是 [PB-03、PB-04、PB-05](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [T05 需求说明](../../public-build/tasks/05-content-media-publishing.md)；
> 数据层现状见 [现状总览](../../public-build/CURRENT_STATE.md) §2.7。
> 自 `docs/public-build/` 移入；旧路径不再保留：CONTENT_AND_MEDIA.md`。

Next 后台的内容、分类和媒体入口使用 Core 的 `platform:content:read/write` 与 `platform:file:read/write` 权限。只读用户可预览保存版本；写入、发布和撤下仍由服务端验证权限。

## 编辑工作流

1. 在“分类”创建名称、标识和描述。
2. 在“内容”新建文章，填写标题、摘要、正文、URL 标识和分类。正文使用本地打包的 Quill 编辑器。
3. 图片从媒体库选择；用于访客阅读的图片须明确上传为公开。插入正文时可填写替代文本。封面以文章标题作为替代文本。
4. “保存草稿”创建内容版本，不改变已有公开内容。“预览保存版本”在新窗口读取当前保存版本，需要后台会话。
5. “发布文章”先保存未保存修改，再发布该版本的正文、SEO、URL 和分类。“撤下文章”让公开列表/搜索和详情不再暴露文章，版本保留。

列表显示草稿、已发布、已撤下及未发布修改，支持关键词筛选和分页。保存失败保留页面输入；会话过期可在新窗口重新登录后重试。离开有未保存修改的编辑页会提示确认。未保存修改不属于预览内容。

## 发布数据

| 数据 | 职责 |
| --- | --- |
| Article.currentVersionId | 后台当前编辑版本 |
| Article.publishedVersionId | 对外发布版本 |
| ArticleVersion.publicationMeta | 该版本的 slug、categoryId |
| Article.slug / categoryId | 对外已发布位置；发布时与对应版本同步 |

公开 API 使用已发布版本，返回扁平 DTO，不返回版本历史和内部账号资料。草稿修改正文、SEO、URL 或分类，必须重新发布才影响访客。多个草稿争用同一 URL 时发布返回冲突，不覆盖现有文章。

服务端在文章及版本写入入口清理 HTML：保留正文、列表、标题、图片和安全链接，移除脚本、事件属性、危险协议与任意内联样式。正文上限 1 MB；发布需要 URL 标识。管理员预览同样使用已清理内容。

## 媒体边界

- `POST /api/files/upload`：后台文件写权限；multipart 中 `accessType=public|private`，默认 private。业务标识使用简单字母、数字、下划线或连字符。
- `POST /api/files/client-upload`：现有 C 端认证与资源策略；只允许私有上传。
- `GET /api/files/list`：后台文件读取权限，返回文件 ID、存储 key、类型和可见性。
- `GET /api/files/:id/content`：后台身份及文件读取权限；可读公共媒体或自身私有文件。私有读取不缓存。
- `GET /api/proxy/file/:key?provider=minio|aliyun`：匿名只能读取登记为 public 的文件及登记的缩略图；未知 key 和私有文件返回 403。
- `DELETE /api/files/:id`：后台文件写权限；正文/封面中仍有版本引用时返回 409。撤下文章不会解除版本引用。

公共媒体支持 PNG、JPEG、GIF、WebP，最大 10 MB。校验 MIME 与实际文件签名；不提供恶意文件扫描或完整图像重编码承诺。SVG、HTML、脚本文件拒绝上传。

默认 Docker 的两个 MinIO 专用桶保持私有，由平台代理签名读取。桶策略移除失败时存储不能进入就绪状态。不要将其他应用共用桶交给平台初始化。外部存储部署也必须保证桶私有；本次真实存储验收覆盖 MinIO，不代表 Aliyun 环境已验收。

## 开发基线影响

统一 TypeORM 迁移 `ContentPublicationBoundary1791150000000` 清理旧文章、文章版本和文章操作日志，然后加入必填版本发布元信息。保留管理员、业务用户、认证配置、分类、文件和会话；文件所有者改为 varchar(36)，已有文件默认私有。该内容基线重建不做旧测试正文回填，不可通过 down 恢复已清理内容。

全新 Setup 写入 Morphix 示例文章及相应元信息。已安装开发实例执行迁移后可直接创建新文章，不自动恢复旧测试文章。第一份公开发布之后的真实数据保护、备份和升级规则另见 T09/T12。

## 复验

```sh
CMS_ADMIN_BROWSER_STATE=.dev/public-build/admin-state.json \
CMS_COMPOSE_PROJECT=morphix-t02 \
mx-env run --no-global -f .env.docker-e2e.local -- \
node scripts/public-build-content-check.mjs

# 同样的会话/实例参数可用于缩略图读取与删除复验
node scripts/public-build-media-check.mjs
```

脚本仅操作自己的本地实例，复用真实后台登录导出的私有浏览器状态，使用现有 CLI 发起公开/受保护请求。若独立启动后台，可通过 `CMS_API_ORIGIN` 指向本地 Gateway。测试创建验收分类、文章与图片，保留记录便于复查。storageState 与 CLI Session 留在忽略目录，不提交令牌或 Cookie。

富文本依赖 [Quill](https://quilljs.com/docs/quickstart)，服务端清理依赖 [sanitize-html](https://github.com/apostrophecms/apostrophe/tree/main/packages/sanitize-html)。网站 SSR、SEO 与配置刷新见 T06；多语言文章见 T07。
