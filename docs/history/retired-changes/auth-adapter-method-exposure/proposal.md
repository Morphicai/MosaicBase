# Proposal

## Why

后台能力目录、适配器执行支持和项目公开清单需要彻底分开。此前 Supabase 只实现 Google Runtime，导致已由供应商配置好的其它跳转方式无法进入统一发布流程；本轮将补齐通用 redirect Runtime，同时平台公开模型不暴露供应商 Driver 名称。

## What Changes

- 供应商已开启方式全部进入能力目录；执行支持、平台路径、验证和发布分别表达。
- 适配器提供安全公开方法描述；平台统一消费描述与发布关系，不按 Google 等名称构造公开清单。
- 适配器返回通用 `redirect`、`credential-request`、`challenge` 交互；`connectionKey` 作为稳定唯一公开 ID，SDK 按 ID 调度交互。
- 保留当前严格认证和身份声明准入；适配器能力目录和配置检查通过后即可发布，不要求管理员试登录。Supabase 跳转型第三方复用通用 OAuth Runtime，Google 额外保留专用证明。
- 适配器公开返回稳定的 `slug`、展示 `name` 和本地图标 `icon`。slug 跨供应商统一，例如所有 Google 路径均使用 `google`，供应商实例仍由 `connectionKey` 区分。
- 发布是 Realm 的 API/SDK 暴露与登录准入配置，不复制上游凭据或建立另一套方法。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `auth-provider-extension`: 适配器公开方法描述与可扩展方法类型。
- `auth-provider-runtime`: 公共清单/唯一 ID/发布准入与 SDK 精确选择。
- `auth-admin-console`: 配置方式默认列表及真实执行状态。

## Impact

Provider Contract、来源与 Runtime 服务、控制面方法类型、Auth SDK/UI、后台方式列表及 Portal 示例。沿用现有 Connection/Binding 与 varchar 字段，无新表或迁移，无兼容别名，无管理 API 写入。
