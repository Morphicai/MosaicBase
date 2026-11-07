# 保留的数据库备份模块

完整跨实例备份/恢复按用户决定延期；当前CMS Compose显式设置BACKUP_ENABLED=false。本文解释保留源码，不作为默认SQLite部署的整站恢复操作手册。实际延期边界见[自部署指南](../../../../../docs/SELF_HOSTING.md#persistence-stop-and-recovery)。

## 当前代码边界

[DatabaseBackupService](database-backup.service.ts)包含数据库导出、压缩、加解密、存储与记录查询；[Controller](database-backup.controller.ts)提供受权限控制的旧模块接口，[Scheduler](backup-scheduler.service.ts)处理定时任务。关闭定时开关不等于删除所有手动接口。

导出路径仍依赖mysqldump npm包及其数据库配置，不能将其描述为已支持默认SQLite、媒体文件、身份秘密和配置的一体化恢复。下载解密文件也不等于已经恢复到干净实例。

## 密钥

BACKUP_ENCRYPTION_SECRET优先于backup.defaultEncryptionSecret配置；当前代码不提供可用默认秘密，并拒绝空值和已知占位值。不能沿用旧指南里的公开默认字符串。相关保护见[加密秘密测试](__tests__/backup-encryption-secret.spec.ts)。

保留的加密文件格式以源码为准，不因使用加密算法就宣称完整备份安全已验收。受保护配置和密钥管理见[环境指南](../../../../../docs/ENVIRONMENT.md)。

## 后续恢复专项

需要在独立OpenSpec中定义数据库、媒体、配置与秘密的一致性范围，验证备份完整性、版本迁移、干净实例恢复与失败行为。使用临时实例和数据，不将旧接口存在、容器保留卷或某次MySQL导出当作该验收完成；当前计划见[T09](../../../../../docs/public-build/tasks/09-backup-recovery.md)。
