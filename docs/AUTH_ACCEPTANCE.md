# Auth 验收指南

Agent 负责选择调用、核对状态和判断业务结果；[Mosaic CLI](../packages/cli/README.md) 提供稳定 HTTP/SDK 调用。普通验证可使用当前 dev，不要求接入 CI 或创建固定场景引擎。

## 证据范围

| 检查 | 能说明什么 | 不能代替什么 |
| --- | --- | --- |
| Contract/单元测试 | 形状、安全边界、状态与失败条件 | 真实上游配置 |
| Nest/SQLite HTTP fixture | Controller、原子事务、目录、Cookie 和 CLI 交接 | 实际云授权/投递 |
| 浏览器 + API fixture | UI、Tab、Logo、组件生命周期和本地表单 | 真实 IdP 登录 |
| 当前 dev 的真实 HTTP/浏览器 | 本地配置、发布、会话和实际供应商调用 | 未实际执行的其它方式/供应商 |
| 上游手工授权/收信/收短信 | 对应真实路径的最终交互 | 所有路径都已通过 |

## 可复用入口

```sh
pnpm --silent mosaic auth methods --realm default-client --json
pnpm --silent mosaic auth session --as user-a --json
pnpm --silent mosaic api call GET /api/auth/realms/default-client/public-config --as anonymous --json
pnpm --filter @mosaic-base/auth-provider-contract test
pnpm --filter @mosaic-base/auth-sdk test
pnpm --filter @mosaic-base/auth-ui test
node scripts/auth-login-modes-ui-e2e.mjs
node scripts/auth-form-ui-e2e.mjs
node scripts/auth-phone-otp-ui-e2e.mjs
```

修改涉及的后台/Driver/Directory 按对应已有测试执行，不以全量重复测试替代范围判断。CLI 密码用受保护环境注入，请求体通过模板/文件/stdin，值不放命令行或文档。

## 配置到会话的闭环

1. 保存来源连接和安全凭据，检查方法目录、覆盖范围与不可用原因。
2. 导入精确方式并发布到项目，核对 public-config 的 key、mode、元数据和排序。
3. 以对应路径完成认证，查询可信 Session 和用户 UUID；检查刷新、退出与未认证状态。
4. 按修改范围验证暂停/结束会话、配置变动、错误/重放、迟到响应与跨来源不回退。
5. 身份关联同时验证可信/未验证邮箱、已存在锚点、占用冲突和独立旧账号证明；不能只检查登录 HTTP 200。

Probe 不发起真实登录。发布不要求先试登录；真实供应商登录是开发验收动作，不能据此把试登录重新变成管理门槛。

通过 Mosaic MCP 验收时，用 `auth_list_setup` 回读来源、Realm 和绑定，再用 `auth_probe_source` 检查供应商。发布或暂停使用 `auth_set_method_publication`，以公开配置和真实 Mosaic 会话核对结果。dev 的邮箱密码、Google、Microsoft 和授权取消路径见 [C 端认证 MCP 验收](../openspec/changes/archive/2026-12-15-add-client-auth-management-mcp/verification.md#交付结果)。

## 真实供应商条件

Supabase 普通消费需要已有项目 URL 与公共 Key；使用现有用户手工登录不需要 Admin Secret Key。只有自动创建专用上游测试账号等管理动作才需要相应管理权限。短信/邮件要真实上游通道，Captcha/特殊策略按适配器实际支持处理。

Better Auth 云社交需要应用凭据和回调，邮件/SMS/Passkey 有各自部署条件。Auth0 托管成功不表示全部内部社交方式已枚举。跨供应商原始主体/联系方式证明要分别留证，fixture 不冒充真实对照。

验收记录写清日期、真实/fixture 范围、结果、数据影响和未通过条件，放到 [历史记录](history/README.md)。当前未完成项目见 [TASKS](../TASKS.md)。

## 当前管理工作区验证

[Mosaic认证工作区验收](../openspec/changes/archive/2026-10-15-public-build-auth-integration-closure/verification.md)覆盖原生来源与项目、策略、只记录不转移的争议审查，以及真实本地Better Auth供应商设置/版本冲突/重启、Portal/AuthSDK登录/刷新/吊销、来源依赖删除和回跳同源。争议数据为受控临时fixture，OTP/虚拟Passkey自动化不等于真实邮件、短信或用户设备投递；云授权和实际密钥轮换保留独立边界。
