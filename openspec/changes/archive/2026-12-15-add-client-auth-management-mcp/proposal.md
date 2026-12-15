# 通过 MCP 管理 C 端认证来源

## Why

Mosaic MCP 已能管理内容和交付。认证来源、供应商探测和登录方式发布仍需在 Admin 操作，导致 Agent 无法用产品入口完成 Supabase 接入和验收。

## What Changes

- 新增五个 C 端认证配置工具，覆盖回读、供应商登记、主动探测、创建隔离登录域和设置登录方式绑定。工具按操作划分，Supabase 是首个开放登记及真实验收的供应商。
- 复用 Admin 的认证控制面、供应商适配器和现有数据模型。读取使用已保存的状态，主动探测单独发起。Supabase 登记使用项目标识和公共客户端 Key。
- MCP 认证读取和写入分别授权。调用时检查当前超级管理员权限，记录操作对象及结果。
- 复用已有验收证据，并在 Supabase 测试项目 `qdvtbohwmenyevootyhc` 和 Mosaic dev 以一次真实 Google 登录验证 MCP 配置能进入正确的 Mosaic 业务会话。既有会话生命周期沿用历史证据。
- 方案 A 的反向链路由独立的 C 端 OIDC 签发变更完成。届时用同一测试项目验证 Morphix 用户 UUID 和原有数据访问。

## Capabilities

### New Capabilities

- `client-auth-management-mcp`：通过 MCP 管理 C 端认证来源、登录域及发布。

### Modified Capabilities

- `cms-mcp-server`：认证工具通过现有 MCP transport 和实时权限检查执行。
- `cms-oauth-server`：公布独立认证读取和写入 scopes，提供明确的同意说明。

## Impact

改动涉及 Mosaic MCP 工具注册、OAuth scope 与 consent、认证控制面调用及使用说明。首轮真实接入使用指定的 Supabase 测试项目和隔离 Realm。Morphix 生产登录与原有 Supabase Provider 配置沿用现状。
