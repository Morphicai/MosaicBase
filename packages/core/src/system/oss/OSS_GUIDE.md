# Core 文件与存储模块

当前使用与部署入口见[存储指南](../../../../../docs/STORAGE.md)，设计与验收归档见[T18](../../../../../openspec/changes/archive/2026-10-19-storage-multi-connection-management/tasks.md)。

- [FileService](file.service.ts)处理上传受理、权限、固定归属、原图/缩略图与删除。
- [FileCatalog](file-catalog.service.ts)管理稳定平台键、媒体投影与引用验证；平台键不等于物理对象键。
- [配置服务](storage-configuration.service.ts)管理连接候选、确切修订测试、原子应用和默认/用途规则。
- [Registry](storage-registry.service.ts)按连接/修订/location缓存驱动并持有在途租约。每次受理仍读数据库状态。
- [对象协议](object-storage.driver.ts)只包含物理对象操作；Local/S3/阿里云均接受明确location，不自行生成平台URL或缩略图。
- [操作服务](storage-operation.service.ts)持久保存失败与清理目标；只清理该操作明确登记的对象，不扫描桶。
- [一次性转换](storage-inventory.service.ts)要求明确源连接、拥有者、原图/缩略图位置及真实字节校验。迁移DDL不访问环境秘密、文件或网络。

公开图片：`GET /api/proxy/file/:fileKey`。管理私有媒体：`GET /api/files/:id/content`。客户端私有媒体：`GET /api/files/:id/client-content`。后两者支持`variant=original|thumbnail`，使用各自的会话身份边界。驱动层不提供平台权限旁路。

存储配置使用独立的`platform:storage:read/write`；媒体权限不允许配置存储秘密。秘密POST不使用通用请求/响应日志采集，只记录安全动作摘要。

备份模块的连接归属和恢复仍为延期范围，存储相关备份操作明确返回`BACKUP_STORAGE_INTEGRATION_DEFERRED`；不再通过旧全局工厂猜测对象位置。
