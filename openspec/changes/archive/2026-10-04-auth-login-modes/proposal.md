# Proposal

## Why

登录流程由供应商决定，统一流程 Hook 会约束不同的验证码、Magic Link、扫码和补证交互。平台需要只统一三种接入方式及可信认证交接，让适配器拥有交互，平台拥有账号与会话。

## What Changes

- **BREAKING** 公开与 Driver 描述统一为 `mode: form | redirect | custom-ui`；删除 credential-request/challenge 作为并列模式和 interaction 别名，同步调用方。
- FormSchema/Challenge 作为 form 的描述工具保留。增加 transaction-scoped 适配器动作入口，支持供应商自主多步处理；不新增统一 useAuthFlow。
- 新增 auth-ui 本地登录组件注册表、组件上下文与限定事务的 bridge。custom-ui 不要求 FormSchema，组件可自行管理流程。
- 适配器服务端返回身份时，平台生成一次性完成票据；完成票据只能在原事务及原发起端兑换，仍经过 RCAM 与平台 Session。
- 保留 OIDC redirect、内置密码和 Supabase 邮箱密码真实实现。测试适配器验证自由步骤／票据交接及发布、取消、过期和重放保护。

## Capabilities

### New Capabilities
- `auth-login-modes`: 三种登录方式、可选表单与本地自定义登录组件协议。

### Modified Capabilities
- `auth-provider-runtime`: 事务动作、完成票据、安全来源重验及三种方式。

## Impact

Provider Contract、API Runtime/Controller/State Store、适配器目录、SDK、Auth UI、后台方式描述、仓库内调用方与验收脚本。复用已有数据库模型与原子 Cache；不迁移或清理已验收的供应商账号。新接入 UI 的公开数据仍不得包含 Secret。真实邮件发送／设备授权供应商接入随后在此协议上实现。
