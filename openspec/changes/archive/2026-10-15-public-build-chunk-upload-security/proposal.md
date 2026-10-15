# Proposal

## Why

Public Build安全核对复现旧`/ws`分片上传匿名连接和匿名`file/merge`消息到达处理器；`files/checkFileExisting`也显式匿名，hash/路径与分片量缺少验证。需要修复真实存储边界并保持仓库内旧后台调用可用。

## What Changes

- WebSocket握手及每次消息复用当前管理员身份/凭据版本与文件写权限，匿名、只读、停用和撤销身份拒绝。
- 分片描述统一验证、受大小/数量限制，暂存路径按管理员隔离；完成文件保留私有，不生成匿名地址。
- HTTP续传查询改为管理员文件写权限并限定本人；同步旧后台鉴权和描述字段，不保留匿名别名。
- 实际Socket/HTTP临时文件验收；保留标准媒体上传与公开/私有读取行为。

## Capabilities

### Modified Capabilities

- `media-access`: 分片暂存与续传属于受权限保护的媒体写流程。

## Impact

Core WS/OSS、旧后台LargeUploadFile调用、测试与接入文档。没有数据库结构迁移或已有站点数据清理，不将分片暂存冒充公开媒体发布。此变更是开源安全准备的前置修复。
