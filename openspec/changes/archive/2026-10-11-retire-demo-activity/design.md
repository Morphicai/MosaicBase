# Design

## Context

演示入口来自 serviceRegistrySeed，而其他三个业务入口来自 builtin-subapps。已有环境保留一条 demo-activity 服务登记；对应样例仍绑定旧 8082 基座。项目的 SQLite/MySQL/PostgreSQL 共用版本化 TypeORM 迁移。

## Goals / Non-Goals

清理唯一退役示例，保留其它业务记录、角色与字典数据。历史迁移和历史验收继续保持当时语义；本变更不实现营销页面、支付渠道或启动新的业务服务。

## Decisions

1. 从种子/SQL 引导入口删除 demo-activity，不增加启动时屏蔽或旧名称转换。
2. 新增单次退役迁移，用现有 portable-data helpers 精确删除 service key、manifest service_key 和专用 collection；仅清理 demo-activity 命名空间的角色码。若有其它服务归组到该入口，提升为顶层而不删除它们。
3. 删除旧示例资产和当前工具依赖；新接入示例指向 examples/mosaic-service。admin-embed 的 test 改为现有 VM 协议测试。

## Risks / Trade-offs

退役示例数据删除不可逆，down 明确拒绝伪造恢复；Git 保留旧示例代码。迁移在事务中执行，已有库运行前记录删除计数，实际验证只移除目标模块记录。

## Migration Plan

先测试完整迁移历史和新安装种子，构建 Core；停止本地 API 后运行现有 migration:run，再启动并检查真实目录、Gateway 404 与页面菜单。C 端和管理员数据保留。
