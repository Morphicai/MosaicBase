# Tasks

## 1. 适配器方法契约

- [x] 1.1 增加安全公开方法描述契约，开放合法 kind 字符串；构建 Contract 并验证未知类型可用、凭据/越权字段拒绝和内置 Policy 校验。
- [x] 1.2 OIDC/Supabase/Native 插件实现公开描述与准确标签；验证 Google 与 Native 原行为、未知类型 fixture 和 Supabase 匿名登录不是 redirect。

## 2. 平台与 SDK

- [x] 2.1 Runtime 通过适配器构造公开清单，发布与 begin 校验描述/准入；DTO/实体类型解除固定名称枚举，保留身份安全规则；用 HTTP/SQLite 和认证回归验证同名多个 ID、未发布拒绝、停用和现有路径。
- [x] 2.2 SDK 仅传 ID 发起跳转，可选类型筛选保持精确；同步 Auth UI 和仓库示例，验证未知类型、交互不匹配、明确 ID 失败不转移与 SSR/订阅回归。

## 3. 后台与闭环

- [x] 3.1 默认列表由适配器 listed 控制，Supabase 只展示上游已开启，OIDC 由插件声明托管入口；准确显示适配器支持/路径/验证/暴露，提供 ID 及安全配置链接；界面测试覆盖关闭项隐藏、隐藏的关闭事实保留和未实现不冒充待导入。
- [x] 3.2 当前 dev 刷新目录，CLI 检查唯一 ID/公开配置和共享 Auth UI 真正准确选择，验证会话；运行必要构建/strict 校验，更新文档并提交。

实施与真实结果见 [方法暴露验收](../../../docs/AUTH_ADAPTER_METHOD_EXPOSURE.md)。Supabase 列表选择已按用户补充明确置于适配器；无数据库结构变更。


## 4. 后续 Runtime 实施（设计 review 后新增，尚未开始）

- [x] 4.1 将平台公开认证入口收敛为通用 `begin({ connectionKey })` 与 `interaction` 结果，移除公开协议对供应商 Driver/Google/password/federated 名称的依赖；验证 redirect、credential-request、challenge 三类交互的 SDK/SSR/订阅行为。
- [x] 4.2 为 Supabase 适配器实现通用第三方 redirect Runtime；已开启的 Apple、Microsoft、GitHub、Kakao 等方式通过统一 PKCE 消费，Google 保留额外 UserInfo/canonical proof；验证 issuer、audience、用户 subject、身份 provider、重放和错误回调。
- [ ] 4.3 为邮箱、手机号/OTP、匿名等非 redirect 方式分别设计 credential/challenge Runtime；未完成前保留能力目录但禁止导入、试登录和发布。
- [ ] 4.4 用当前 dev 完成至少一条新增 Supabase redirect 方式的真实试登录、发布、SDK/Auth UI/Portal 会话验收，并更新架构与验收记录。代码 Runtime 已接入，仍缺供应商账号实际授权证据。
