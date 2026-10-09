# Proposal：M3 媒体库与选择器

## Why

文章编辑器 M2 需要图片选择器；老后台的 OSS upload/list/delete 已在 Core，系统里公开与私有文件的边界清晰，新后台 `/media` 演示页没有真实存储读写。内置本地文件系统 provider 已定为默认（D-04 修订），本变更先接入现有 provider（minio/aliyun/memory，工作中可全敏感数据驱动），不接受 provider 迁移负担。

## What Changes

- 新建 mosaic-admin 真实 `/media`：上传（拖拽或点选）、文件网格（缩略、名称、尺寸、公开/私有/上传者、引用计数）、删除含引用拦截 Dialog。
- 图片封面与正文的统一 MediaPicker Drawer：上传单张/选择库（可调试+最近列），接入 `oss.upload` 与 `oss.list`；编辑器先接到子上正重复的 go。
- 删除前验证：若被文章/coverImages 引用，Dialog 列出引用位置、可修改选择删除后改置空或取消；取消时不发出删除请求。
- 访问控制：`platform:file:read` 进页；`platform:file:write` 上传与删除；私有文件列表按拥有者过滤，公开文件共同访客可见。

## Capabilities

### New Capabilities

- `media-picker`: 上传、列表、引用检查删除、编辑器选图 Drawer。

### Modified Capabilities

无。

## Impact

mosaic-admin 媒体页与 MediaPicker 组件；OSS 接口为既有接口，数据里修改 accessType 与缩略图编码可或上传时指定；不改默认。
