# Provider React 接入组件

当前默认能力为接入已有供应商、公开探测和外部配置引导。组件在部署期登记并随后台构建，运行在可信父应用上下文中；没有远程微前端加载或安全沙箱。真实状态见 [验收记录](history/auth/records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。

## 服务端插件

现有 Provider Extension 的 `config` 使用 Onboarding/Config 入口，提供字段校验/规范化和以下能力：

| 方法 | 行为 |
| --- | --- |
| inspect(context) | 返回当前来源的安全范围、连接/方法状态、coverage、时间/版本、issues/actions |
| describeMethod(context, methodKey) | 服务端生成内部 Runtime 描述和通用 interaction；不能由浏览器指定 Driver/issuer |
| describePublicMethod(connection, method) | 返回安全公开名称、可扩展 kind、交互和 Policy；平台填入唯一 ID 和项目发布关系 |
| checkRuntime(connection) | 检查供应商执行配置，返回安全缺项；不改变用户、Session 或发布 |
| validateRuntimeSecret(input)（可选） | 校验运行凭据类型，如拒绝特权 Key |

Manifest 中可声明 `admin: { panelKey }`、必要输入字段、运行公开字段/身份字段白名单。Management Adapter 可以作为未来扩展保留，不是显示接入组件的前提。

平台提供实例权限、Credential Store、固定身份范围、事务和安全输出校验。插件获得的凭据仅限当前实例，原值不进入 inspection/SDK/组件 props。配置改动须经过服务端重新验证。

## 前端部署登记

```jsx
providerPanels.register('example', 'example-connect', ExampleConnect);
```

已有 Supabase、Auth0、Better Auth、标准 OIDC 和平台内置认证组件。可选第四个参数负责把公开 Runtime 配置转换为表单值；转换规则属于插件登记，不放在平台主页面。

自定义组件得到当前来源的安全摘要、Manifest、Ant Design form、inspection、busy，以及固定来源 API 与 `onChanged`/`onDirtyChange` 等普通回调。调用 API 完成连接保存/重新检查，父应用再次读取服务端结果。组件不能直接声明已验证/已发布。

来源切换时卸载旧组件，迟到结果不污染新来源；错误边界限制在当前插件。新输入凭据提交后清理，存量凭据不回显；官方外链由插件按当前项目生成，平台检查 URL，不携带 Token/Secret。

## 当前接口

| API | 用途 |
| --- | --- |
| GET `/api/auth/onboarding/catalog` | 已部署插件的安全描述 |
| POST `/api/auth/onboarding/sources` | 插件规范化来源与运行配置 |
| POST `.../sources/:type/:key/configuration` | 编辑原来源、保存/轮换运行凭据 |
| GET `.../integrations/:key/inspection` | 当前有效安全快照，首次/过期进行有界检查 |
| POST `.../integrations/:key/inspect` | 主动重新检查，无上游写入 |
| GET `.../integrations/:key/methods` | 同一检查结果附加平台支持/试登录/本地开关/发布状态 |

试登录是可选开发验收，不是发布前置条件。Probe 不发起登录、不创建用户/Session，导航或组件通知不等于配置通过。普通接入不要求旧管理 OAuth/rediscover/manual plan；已有 settings 能力的插件可提供固定来源的管理请求，例如 Better Auth。调用方使用当前接口，不保留旧路由别名。

Supabase 接入组件显示固定平台 callback 与单独的 `callback?state=*` 白名单规则；规则只用于上游 Redirect URLs，不能填入平台 callback 字段。检查结果提供当前项目 URL Configuration 入口，避免重复尝试登录或更改原 Site URL。

供应商默认方法展示由 `ProviderInspectedMethod.listed` 决定；平台组件不按 Google 等名称/上游开关/保存路径猜测。Supabase 隐藏未配置/关闭项，并在方法区提供供应商配置链接。详情见[方法与暴露说明](AUTH_ADAPTER_METHOD_EXPOSURE.md)。

适配器方法描述必须区分能力目录和项目公开清单：目录可包含已开启但尚无 Runtime 的方式，公开 API/SDK 只返回可执行、通过配置准入且已发布的 Connection。UI 使用 `mode: form | redirect | custom-ui`；form/challenge 是可选描述工具，不按供应商名编排步骤。
