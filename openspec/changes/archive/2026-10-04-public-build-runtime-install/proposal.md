# Proposal

## Why

现有 Docker 安装仅复制部分 workspace 清单，生产编排强制依赖可选业务与开发机默认地址。首版需要能在空数据环境运行基础 CMS 的独立组合。

## What Changes

- 默认 CMS Compose 提供 API、Portal、Admin、Better Auth、Redis、MinIO 与入口代理；扩展业务继续使用现有业务编排。
- 以完整 workspace 构建分角色运行目标，排除秘密、本机数据与缓存，统一工具版本。
- 提供运行配置初始化、迁移/健康检查、数据卷和公开 URL 文档。
- 用全新项目/卷验证 Setup、登录和重建，暂用现有 Admin，T04 替换。

## Capabilities

### New Capabilities

- `cms-self-hosted-runtime`: 默认 CMS 安装、运行配置、持久化及首次初始化行为。

### Modified Capabilities

无。入口继续遵守现有 gateway-topology。

## Impact

Dockerfile、Compose、入口脚本、构建配置与实际阻断构建的类型问题；数据库结构仍使用现有 TypeORM 迁移，默认 SQLite，不改写测试数据。
