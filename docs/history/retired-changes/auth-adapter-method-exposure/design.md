# Design

## Context

基点 main `1901d3b`，本轮已完成通用 SDK begin 和 Supabase redirect Runtime。截图与 MethodPanel 代码证明“尚未接入”同时表示 adapter 未实现和 Connection 未创建。SDK 已有 connectionKey，却还强制 kind 三选一。Runtime 的 publicMethod 函数也在核心按名称构造描述。现有 Credential Store、RCAM、严格身份声明准入及会话继续有效。

## Goals / Non-Goals

Goals：供应商适配器拥有公开方法知识；平台只消费安全描述和发布关系；唯一 ID 直接驱动 SDK/UI；列表只呈现有效配置与已有路径。

Non-Goals：本轮不实现邮箱/手机号/匿名等非 redirect Runtime；不修改可信邮箱/规范身份准入，不做管理 API 或上游写入，不增加数据迁移。方法的展示类型可扩展不意味着新身份声明已受信。

## Decisions

- 在现有 inspection 契约增加 `describePublicMethod(connection, method)`，返回安全 kind/slug/name/icon/interaction/credentialRequest；连接 Key、排序与 Realm 发布仍由平台填入。注册插件负责描述与 checkRuntime，平台安全校验后调用，不保留核心 publicMethod 名称分支。
- kind 为受长度/格式限制的字符串。现有 varchar(32) 可存储，DTO/Contract/SDK 同步调整；已有内置命名常量只用于其协议/证明实现，不限制公开名称。
- slug 是跨供应商统一身份；标准值包含 google、microsoft、apple、github、facebook、discord、kakao、linkedin、twitter、wechat、slack、workos、keycloak、bitbucket、gitlab、notion、spotify、zoom、email、phone、username-password、anonymous、oidc、saml、custom。icon 是本地图标 key，默认与标准 slug 相同；扩展 slug/icon 只接受安全 key。
- connectionKey 不变，不另造 methodId。供应商 methodKey + Integration 区分上游路径，导入后平台稳定 Key 区分同名多个供应商。后台提供复制 ID，前台调用 `beginRedirect({connectionKey})`；可选 kind 筛选仍可选择同类首个方式。
- 供应商能力目录由适配器的 `listed` 提供。Supabase 将上游开启的方式设为 listed=true，适配器执行描述通过 `describeMethod` 单独决定 `supported`。未配置/关闭项不进入目录；上游开启但未实现项保留并显示不可执行。OIDC 插件可以声明托管入口。平台 UI 只消费目录，不再另设上游开关列。快照版本升为 4，旧缓存自然重新探测，不做数据回填。前台公开 API/SDK 仍只返回通过执行准入、配置检查并发布的方式。
- 发布是 Realm Binding 启用。公开配置和 begin 共用准入，按服务器固定 ID/配置执行；UI 仅识别交互。Supabase 跳转方式已具备通用 Runtime，输入/挑战方式另行实现；标签与配置引导由插件提供。
- 项目登录管理表直接消费服务端 summary 中的标准可见 Connection，不按 kind 枚举过滤；只显示配置检查和发布状态。有效按钮预览直接读取所选 Realm 的 public-config，与 SDK/C 端共用准入。发布、取消发布后重读，项目切换或卸载时忽略旧请求；读取失败显示错误。服务端按 displayOrder、connectionKey 排序，保证相同序号时 API/SDK/后台预览/默认 UI 一致，也避免数据库顺序变化导致配置版本波动。


### 通用交互与执行边界

能力目录和公开登录清单分开。适配器的 `inspect` 返回供应商能力方式；`describeMethod` 返回内部执行描述；`describePublicMethod` 返回平台安全公开描述。平台不读取或分支判断 Driver 名称，只验证描述是否存在、交互是否合法、Connection 是否启用和配置是否通过；管理员不执行试登录验收。

公开交互只有三类：

- `redirect`：统一授权地址/Code/PKCE 事务。Supabase 的 Google、Apple、Microsoft、GitHub 等跳转方式可以复用一个通用 OAuth Runtime。
- `credential-request`：适配器返回安全输入字段和 Policy，平台完成事务与 Session。
- `challenge`：适配器返回 OTP/验证码/设备挑战描述，平台负责一次性事务和重放防护。

Google 的规范 subject、UserInfo 和可信邮箱属于适配器内部增强，不改变公开交互仍为 `redirect`。Supabase 其它第三方只在有通用 Runtime 和供应商用户证明时发布；邮箱/手机号等输入方式等待后续 Runtime。

### 后台操作收拢

方式表发布状态取 summary Binding，适配器仅负责方法目录。每行常驻发布/管理发布与更多操作；来源级危险动作移入来源操作，结束会话明确范围并保留确认。接入向导移除重复方式表与旧试登录门槛。发布弹窗优先选既有发布，区分保存展示和首次发布，禁止未修改重复提交；暂停路径仍可取消发布。仅调整前端，不增加兼容入口或新的状态存储。

## Risks / Trade-offs

- 展示类型扩展可能被误认为额外身份证明受信 → 原有证明准入保持，目录/描述不授权任意 canonicalIdentity 或 verifiedEmail。
- 缓存保留旧标签 → 当前实例显式重新检查刷新安全快照，不做旧字段转换。
- 未开启方式隐藏后难找入口 → 在方法区提供适配器官方后台链接和重新检查。

## Migration Plan

无 DB 结构改变。先扩 Contract，再更新已部署适配器、服务端描述/发布、SDK/UI 和调用示例，最后定向测试、当前 dev 公共配置/准确 ID 与浏览器回调验收。保留已通过的原 Google 证明和会话链路。
