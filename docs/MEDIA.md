# 媒体上传、访问与内容使用

后台 `/media` 使用 Core 文件 API。上传成功代表文件已经写入所选存储，并登记数据库元数据；列表不是浏览器本地占位。

## 默认存储

空实例未指定 `STORAGE_PROVIDER` 时引导local连接，文件根目录为 `STORAGE_DATA_DIR`，未配置则为Core工作目录下的 `data/media`。引导后以数据库连接/策略为准。平台 `fileKey` 为稳定访问身份，实际objectKey、连接和原图/缩略图位置单独登记；不得把平台key拼成磁盘路径。请求缩略图时，在对象写入前生成JPEG，统一默认200×200，宽高各1–4096、质量1–100。供应商的真实云授权仍需独立验收。

数据库和文件目录需要一起持久化。更换数据库或文件根目录不会自动搬迁已有媒体。所选 provider 的配置无效会明确失败，不静默切换到其他存储后端。远程存储配置见[文件存储](STORAGE.md)，Docker卷说明见[自部署指南](SELF_HOSTING.md)；Local与RustFS的保留卷重建范围见[验收状态](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)；真实云账号及完整备份恢复仍单独验证。

## 可见性与操作

| 操作 | 当前约定 |
| --- | --- |
| 上传 | 文件写权限；默认私有，可显式选择公开。单文件上限 10 MB；一次操作携带UUID uploadId；显式重试复用同一值。失败/清理中不返回虚假成功，同批已成功文件保留 |
| 公开图片 | 仅允许 PNG、JPEG、GIF、WebP；匿名经 `/api/proxy/file/{fileKey}` 读取登记为公开的原图与缩略图 |
| 私有文件 | 后台使用 `/api/media/{id}/content`，由 HttpOnly 会话转发至 Core `/api/files/{id}/content`；需要文件读权限且是拥有者；响应 `private, no-store` |
| 复制/打开 | 公开媒体复制公开地址；私有媒体复制需要登录的登记 ID 地址，复制不会把文件变为公开 |
| 预览 | 图片实际解码，音频/视频使用浏览器原生播放控件；编码兼容性由浏览器决定，不支持时提示打开或下载。PDF/其他文件提供打开或下载 |
| 内容选取 | 只允许选择公开图片，保留原始名称并生成可编辑的替代文本；私有和非图片资源不可作为公开文章图像插入 |
| 删除 | 文件写权限；需确认文件名。已有内容版本或站点配置引用时返回冲突；删除先登记状态和对象清单；部分失败保留待处理记录，全部确认后才清除记录 |

匿名代理不会因知道对象键而允许读取私有原图或其缩略图。其他运营账号即便能查看媒体列表，也不能读取拥有者的私有文件。

媒体列表展示连接名称和文件状态；只有已就绪且当前连接可访问的资源提供预览、复制和选用。文章/站点图片选择器上传默认公开，分别声明`article-image`/`site-brand`用途，后台按实际权限验证。私有缩略图使用认证入口，不会为方便预览改成公开。

一次上传失败后，显式重试沿用同一`uploadId`；需要换作一次新上传时明确重新选择。待删除媒体不会立即消失或假报成功，可在「存储→操作与恢复」查看原因及重试。被停用的连接暂停恢复；结果未知的上游操作需检查后显式处理。

## C 端与 SDK

公开媒体通过已发布文章的 `content` 和 `coverImages` 消费。文章 SDK 返回真实公开 URL；应用按自己的 API origin 解析相对地址，Portal 已提供同源文件代理。授权预览和草稿内容遵循文章接口的独立权限边界。

```ts
const article = await client.article.getBySlug('hello', 'en-US');
const cover = article?.coverImages[0];
const imageUrl = cover ? new URL(cover, apiOrigin).toString() : undefined;
```

SDK 使用见 [client-sdk](../packages/client-sdk/README.md)。后台上传和管理写接口不进入匿名 C 端 SDK。Portal 通用 API 代理按二进制字节转发请求，避免 multipart 图片被文本重新编码。

本地原图和缩略图是实际文件；不要把公开 URL 当作磁盘路径，也不要把私有认证 URL 放进公开文章。独立应用使用 [platform-client](../packages/platform-client/README.md) 的 `uploadFile` 与 `downloadFile` 处理用户委托的私有媒体；服务端固定 client-media 用途，按实际会话的用户、身份类别和realm检查归属。

## 旧后台分片暂存

旧React后台的分片协议使用 `/ws` 命名空间，握手通过 `auth.token` 携带当前管理员Bearer凭据，不能将其放在URL中。连接及每次 `file/upload`、`file/merge` 消息均检查当前身份和 `platform:file:write`；改密/重置、停用和移除权限对既有连接生效。

续传使用 `GET /api/files/checkFileExisting`，需要同样的写权限，参数为 `name/hash/size/total/chunkSize`。状态只包含当前管理员自己的索引；不会读取或合并另一人的分片。hash为小写MD5/SHA256十六进制，单片最多10MiB、总量最多1GiB、最多1024片。名称、索引、字节数和描述必须一致，相同分片可以重试，内容冲突不覆盖原字节。

暂存目录通过 `MOSAIC_CHUNK_UPLOAD_DIR` 指定，默认位于 `STORAGE_DATA_DIR/.chunks`；未设置媒体根目录时使用Core工作目录的 `data/.chunks`。该目录需保持私有，按管理员隔离。合并结果仍是私有暂存，不生成媒体库记录或公开URL；新后台的10MB标准媒体上传与文章消费继续使用上面的文件API。旧无主暂存布局不回填，也不自动清理已有文件。
