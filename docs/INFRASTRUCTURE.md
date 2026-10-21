# 基础设施与支持边界

本文描述当前运行组合与源码入口。安装步骤见[自部署](SELF_HOSTING.md)，目标能力见[平台需求](PLATFORM_CAPABILITY_REQUIREMENTS.md)，实施状态以[Public Build](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)为准。

## 默认运行组合

| 能力 | 默认 CMS 生产组合 | 本地开发与可选组合 | 实现入口 |
| --- | --- | --- | --- |
| 平台数据 | SQLite，独立命名卷 | SQLite；MySQL 需明确配置，PostgreSQL 运行时未纳入当前支持承诺 | [数据库配置](../packages/database-config/src/database-config.factory.ts) |
| 对象存储 | local，媒体卷，原图与缩略图真实落盘 | 可选RustFS、R2、Supabase S3、AWS S3、TOS及阿里云OSS；云端实际验收分开，memory不持久化 | [配置与支持边界](STORAGE.md)、[本地存储](../packages/optimus-api/src/system/oss/local-storage.service.ts) |
| 缓存与认证状态 | 普通缓存memory，认证状态database，随SQLite持久化 | Redis可显式选择；认证状态故障拒绝且不降级memory | [缓存与认证状态](CACHE.md)、[缓存装配](../packages/optimus-api/src/system/cache/cache.factory.ts) |
| 身份与权限 | Core 维护平台账号、会话和授权 | 外部认证供应商提供证明，不能替代平台权限判断 | [认证架构](AUTH_ARCHITECTURE.md) |
| 应用路由 | Portal/Admin → Core Gateway → 已登记应用 | Zone 页面与受控管理 iframe；完整 module loader 未完成 | [Gateway](GATEWAY_SCOPE_ROUTING.md)、[应用接入](APPLICATIONS.md) |
| 应用数据 | 各应用自己的数据库和迁移 | Notes 是独立 SQLite 参考，不直读平台表 | [Notes](../examples/mosaic-notes/README.md) |

[CMS Compose](../docker-compose.cms.yml)是默认安装组合：Core、Portal 和 mosaic-admin，无需Redis。旧 docker-compose.prod.yml、optimus-ui 和业务服务源码不是当前默认安装步骤。当前实测平台为 Linux arm64；配置工厂支持某个引擎或镜像可以构建，不等于该组合已经完成应用运行验收。

MySQL全量迁移可执行,实体与迁移结果的schema差异已通过单一收敛迁移收口,全新库与增量库schema:log均为"up to date",CI已全绿;证据见[开源准备归档](../openspec/changes/archive/2026-10-21-public-build-open-source-readiness/tasks.md#3-ci基线收口)。默认SQLite/RustFS的验收不代替MySQL结构检查。

## 数据和配置生命周期

Core 在监听前执行正常的 TypeORM 版本迁移，`DB_SYNCHRONIZE=false`。应用维护自己的迁移；平台迁移不能替应用写业务表。数据库连接失败不得被当作切换 SQLite 的理由；配置工厂只在没有外部数据库配置时选择 SQLite。

本地开发配置、数据库、媒体和身份秘密不进入 Git。实际目录及启动说明见[环境指南](ENVIRONMENT.md)，容器卷与生产 key 要求见[自部署指南](SELF_HOSTING.md)。重启和容器重建保留原秘密，尤其是凭据加密与账号标识查找 key。

保留数据库和媒体卷可以维持容器重建后的数据，不等于跨实例恢复。完整备份/恢复仍延期；不要把 memory 存储、临时验收库或本机上传当作可交付的数据恢复方案。

## 扩展与验证

- 新应用通过 SDK/HTTP、服务目录和 Gateway 接入；业务持有自身数据，不直接依赖 Core Entity。
- 新数据库、缓存或存储组合需验证实际应用启动、正常读写、权限拒绝、故障与持久化，不能只检查配置对象或空库迁移。
- 云认证、邮件/SMS、额外 CPU 平台和多机部署按实际配置独立验收。
- 生产依赖风险按最终镜像和当前可达路径复核，不能把某次版本告警计数或历史验收当作永久结论。

早期选型、分阶段实施记录与未执行方案保留在[基础设施研究](history/research/INFRASTRUCTURE_ABSTRACTION.md)和[旧实施计划](history/legacy-specs/README.md)。它们提供设计背景，不是当前安装和支持矩阵。
