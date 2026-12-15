# Tasks

## 1. MCP 控制面

- [x] 1.1 增加认证读取和写入 scopes、同意说明、工具发现与实时超级管理员校验。
- [x] 1.2 复用 Admin 服务交付五个工具。将供应商登记由 `providerKind` 路由到已部署适配器。回读使用已保存状态，探测单独发起，发布和回退共用一个绑定入口。
- [x] 1.3 定向验证权限变更、回读零外部探测、创建方式后绑定失败并安全重试、撤销重放和目标 Realm 范围。用第二种适配器检验通用字段契约，复用受影响的已有自动化测试。

## 2. 真实供应商验收

- [x] 2.1 将工具发布到 dev，通过 Trellis 托管的 Mosaic MCP 客户端完成 OAuth 同意并回读新增工具。
- [x] 2.2 用 Supabase MCP 读取项目 `qdvtbohwmenyevootyhc`，用 Mosaic MCP 登记或复用来源，把 Google 发布到隔离 Realm。
- [x] 2.3 从显式绑定测试 Realm 的入口通过官方 Auth SDK 完成一次真实 Google 登录，回读可信用户及会话 Realm。通过 MCP 暂停测试绑定，核对测试方法已移除、默认 Realm 配置与初始状态一致。现有 Supabase 回调配置已满足验收。
- [x] 2.4 记录来源、Realm、一次真实回调和 MCP 回退证据，链接历史刷新、退出及暂停验收。记录确需补测的变更路径，更新 MCP 指南。

## 3. 方案 A 的下游依赖

Mosaic C 端 OIDC 签发属于独立变更，需定义与 Admin/MCP OAuth 的隔离和退出边界。签发能力落地后，在测试 Supabase 项目配置 Mosaic OIDC，再验证 Morphix 老用户 UUID、原有数据访问和登录退出。本变更以第二阶段的 Supabase → Mosaic 验收为完成条件。
