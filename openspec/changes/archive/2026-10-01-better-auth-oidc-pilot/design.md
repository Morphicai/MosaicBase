# Design

## Context

Better Auth 1.7.6 固定源码已研究，平台尚无其服务。OAuth Provider/JWT 可提供 OIDC，但新服务/完整插件表尚未实现；依赖联邦基础实现，不依赖真实 Google。

## Goals / Non-Goals

Goals：独立 IdP 与平台 RCAM/Session 互操作闭环。Non-Goals：不替换平台用户模型、不 scoped DB Adapter、不平台私有 ticket 桥、不承诺每个托管 Google 已有原始证明。

## Decisions

- 新包 auth-provider-better-auth-service，Node22/ESM，固定 better-auth 与 oauth-provider/jwt 版本（按 1.7.6 发布检查实际插件版本），分配端口并 health。库认证页面和 cookie 在独立 origin。
- 平台通过标准 OIDC 客户端接入，先发布托管供应商入口；Google 单独方式需精确当前证据，不仅跳转 hint。
- 运行 SQL 使用官方支持的数据库 Adapter；固定 core/插件 schema映射 op_ba_*，统一 TypeORM MigrationInterface 是唯一结构源。官方 generate 只作审查参考，不运行 migrate/synchronize。映射不足时最小补充适配并记录证据，不先改全库 CRUD。
- Domain 只控制平台映射；凭据隔离用独立实例。保守禁用库侧未验证隐式链接，平台不越权绕过供应商内安全流程。供应商认证成功/平台拒绝记录失败且不自动删账号。
- 业务 SDK 只持平台 Cookie；保留原生 username，无强制邮箱。外部 Google 验收另记，不阻止真实本地 OIDC 试点归档。

## Risks / Trade-offs

[官方插件迁移/版本] → 固定源码 schema 与实际 SQLite/MySQL 成功流，不能只建四张 core 表。
[库只返回账号身份] → 托管入口明确；来源原始锚点、方式和补证是后续单独门槛。
[独立页面/运维] → 提供启动及 CLI 手册，无平台业务旁路。

## Migration Plan

先独立服务/统一迁移/注册固定 RP，再本地用户登录、稳定 ID、refresh/logout、停用和 RCAM 拒绝验收；失败关闭新实例，不改既有平台账号。依赖和 lockfile 按 Linux/frozen 规则操作。
