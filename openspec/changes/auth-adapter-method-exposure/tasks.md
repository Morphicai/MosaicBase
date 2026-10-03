# Tasks

## 1. 适配器方法契约

- [x] 1.1 增加安全公开方法描述契约，开放合法 kind 字符串及标准 slug/name/icon；构建 Contract 并验证未知类型可用、凭据/越权字段拒绝和内置 Policy 校验。
- [x] 1.2 OIDC/Supabase/Native 插件实现公开描述与准确标签；验证 Google 与 Native 原行为、未知类型 fixture 和 Supabase 匿名登录不是 redirect。

## 2. 平台与 SDK

- [x] 2.1 Runtime 通过适配器构造公开清单，发布与 begin 校验描述/准入；DTO/实体类型解除固定名称枚举，保留身份安全规则；用 HTTP/SQLite 和认证回归验证同名多个 ID、未发布拒绝、停用和现有路径。
- [x] 2.2 SDK 仅传 ID 发起跳转，可选类型筛选保持精确；同步 Auth UI 和仓库示例，验证未知类型、交互不匹配、明确 ID 失败不转移与 SSR/订阅回归。

## 3. 后台与闭环

- [x] 3.1 默认列表由适配器 listed 控制，Supabase 只展示上游已开启，OIDC 由插件声明托管入口；准确显示适配器支持/路径/验证/暴露，提供 ID 及安全配置链接；界面测试覆盖关闭项隐藏、隐藏的关闭事实保留和未实现不冒充待导入。
- [x] 3.2 当前 dev 刷新目录，CLI 检查唯一 ID/公开配置和共享 Auth UI 真正准确选择，验证会话；运行必要构建/strict 校验，更新文档并提交。

实施与真实结果见 [方法暴露验收](../../../docs/AUTH_ADAPTER_METHOD_EXPOSURE.md)。Supabase 列表选择已按用户补充明确置于适配器；无数据库结构变更。


## 4. 后续 Runtime 实施（设计 review 后新增）

- [x] 4.1 将平台公开认证入口收敛为通用 `begin({ connectionKey })` 与 `interaction` 结果，移除公开协议对供应商 Driver/Google/password/federated 名称的依赖；验证 redirect、credential-request、challenge 三类交互的 SDK/SSR/订阅行为。
- [x] 4.2 为 Supabase 适配器实现通用第三方 redirect Runtime；已开启的 Apple、Microsoft、GitHub、Kakao 等方式通过统一 PKCE 消费，Google 保留额外 UserInfo/canonical proof；验证 issuer、audience、用户 subject、身份 provider、重放和错误回调。
- [ ] 4.3 为邮箱、手机号/OTP、匿名等非 redirect 方式分别设计 credential/challenge Runtime；未完成前保留能力目录但禁止导入和发布。
- [x] 4.4 用当前 dev 自动完成至少一条新增 Supabase redirect 方式的发布、列表/预览、SDK/SSR/Portal 展示、取消发布和配置恢复，并更新架构与验收记录。管理员不执行试登录；实际供应商授权由开发者按需验证，不据展示验收声称会话已验收。

## 5. 项目列表修复

- [x] 5.1 移除项目表 kind 白名单与预览强制试登录；预览共用 public-config、相同序号稳定排序；回归测试覆盖任意类型、项目范围、写入刷新、不可用路径及读取失败。
- [x] 5.2 提供可复用当前 dev 的 CLI + Playwright 发布/取消发布闭环；恢复原绑定、保留会话；运行定向测试和必要构建，更新实际证据并提交。

4.3 为后续输入/挑战 Runtime 的独立工作，本次发布闭环不扩展该范围。

实际检查、数据影响与复用命令见 [项目发布验收](../../../docs/AUTH_PROJECT_PUBLICATION_ACCEPTANCE_2026-10-03.md)。

## 6. 后台操作与发布状态

- [x] 6.1 检查来源、方式、发布、配置和高级页面；收拢次级操作和危险动作，移除重复步骤与试登录门槛；以平台 Binding 显示发布数量/项目名称；已发布路径使用管理发布，未修改禁止重复提交。
- [x] 6.2 回归验证发布事实刷新、多项目、暂停后管理、权限和确认；真实 dev 验证来源状态/主操作、发布/取消与 API/SDK/Portal，同步文档并提交。

## 7. 适配器展示身份与来源收敛

- [x] 7.1 为适配器公开方法增加标准 `slug/name/icon`，统一跨供应商 Google/Microsoft 等身份，SDK、Auth UI、后台和 public-config 消费这些字段。
- [x] 7.2 移除管理后台试登录入口和重复上游开关展示；适配器能力目录与配置检查决定发布；取消 Google 直连来源注册，Google 仅通过供应商适配器接入。
