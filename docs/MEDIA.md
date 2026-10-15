# 媒体上传、访问与内容使用

后台 `/media` 使用 Core 文件 API。上传成功代表文件已经写入所选存储，并登记数据库元数据；列表不是浏览器本地占位。

## 默认存储

未指定 `STORAGE_PROVIDER` 时采用 `local`。文件根目录为 `STORAGE_DATA_DIR`，未配置则为 Core 工作目录下的 `data/media`；按运行环境和业务分目录，完整对象键保存在媒体记录的 `fileKey`。`admin-media` 图片另生成 256×256 JPEG 缩略图。

数据库和文件目录需要一起持久化。更换数据库或文件根目录不会自动搬迁已有媒体。所选 provider 的配置无效会明确失败，不静默切换到 MinIO。远程存储配置与 Docker 卷说明见[自部署指南](SELF_HOSTING.md)；本地进程重启通过不等于已经验证云存储、容器重建或完整备份恢复。

## 可见性与操作

| 操作 | 当前约定 |
| --- | --- |
| 上传 | 文件写权限；默认私有，可显式选择公开。单文件上限 10 MB；失败后可重试，同批已成功文件保留 |
| 公开图片 | 仅允许 PNG、JPEG、GIF、WebP；匿名经 `/api/proxy/file/{fileKey}` 读取登记为公开的原图与缩略图 |
| 私有文件 | 后台使用 `/api/media/{id}/content`，由 HttpOnly 会话转发至 Core `/api/files/{id}/content`；需要文件读权限且是拥有者；响应 `private, no-store` |
| 复制/打开 | 公开媒体复制公开地址；私有媒体复制需要登录的登记 ID 地址，复制不会把文件变为公开 |
| 预览 | 图片实际解码，音频/视频使用浏览器原生播放控件；编码兼容性由浏览器决定，不支持时提示打开或下载。PDF/其他文件提供打开或下载 |
| 内容选取 | 只允许选择公开图片，保留原始名称并生成可编辑的替代文本；私有和非图片资源不可作为公开文章图像插入 |
| 删除 | 文件写权限；需确认文件名。已有内容版本或站点配置引用时返回冲突；未引用对象删除原图、派生缩略图和记录 |

匿名代理不会因知道对象键而允许读取私有原图或其缩略图。其他运营账号即便能查看媒体列表，也不能读取拥有者的私有文件。

## C 端与 SDK

公开媒体通过已发布文章的 `content` 和 `coverImages` 消费。文章 SDK 返回真实公开 URL；应用按自己的 API origin 解析相对地址，Portal 已提供同源文件代理。授权预览和草稿内容遵循文章接口的独立权限边界。

```ts
const article = await client.article.getBySlug('hello', 'en-US');
const cover = article?.coverImages[0];
const imageUrl = cover ? new URL(cover, apiOrigin).toString() : undefined;
```

SDK 使用见 [client-sdk](../packages/client-sdk/README.md)。后台上传和管理写接口不进入匿名 C 端 SDK。Portal 通用 API 代理按二进制字节转发请求，避免 multipart 图片被文本重新编码。

本地原图和缩略图是实际文件；不要把公开 URL 当作磁盘路径，也不要把私有认证 URL 放进公开文章。独立应用需要私有业务上传时，应按自己的身份与权限设计消费接口。
