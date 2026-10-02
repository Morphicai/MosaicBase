# Proposal

## Why

后台把“适配器未实现”显示成“尚未接入”，并默认展示大量未开启方式。公开方法描述和 SDK 类型仍只接受三种名称，影响供应商插件扩展及按唯一 ID 选择登录路径。

## What Changes

- 已配置方式与已有平台路径作为默认列表；其余通过适配器提供的供应商后台链接引导。启用/执行支持/保存路径/验证/发布分别表达。
- 适配器提供安全公开方法描述；平台统一消费描述与发布关系，不按 Google 等名称构造公开清单。
- 方法类型可扩展，`connectionKey` 作为稳定唯一公开 ID；SDK 按 ID 发起跳转，类型筛选只作为可选便利能力。
- 保留当前严格认证和身份声明准入；已开启但适配器无执行能力不允许发布。Supabase 本轮仍只有已实现 Google 执行，不虚构 Apple/Microsoft 已实现。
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
