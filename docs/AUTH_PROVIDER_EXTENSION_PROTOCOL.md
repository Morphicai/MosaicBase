# Auth 供应商插件协议

## 职责与当前入口

插件负责供应商连接字段、范围、检查、方法描述与认证执行；平台负责权限、凭据隔离、准入、发布、账号归属和业务 Session。管理 OAuth 不是普通接入前提；有管理能力的供应商可通过安全 settings 接口增强，例如 Better Auth。

契约来源：[Inspection](../packages/auth-provider-contract/src/inspection.ts)、[Driver 与身份结果](../packages/auth-provider-contract/src/index.ts)、[部署登记](../packages/auth-provider-contract/src/extension.ts)、[后台组件](AUTH_PROVIDER_ADMIN_COMPONENTS.md)。这些是实际接口，不使用旧 interaction 协议。

## 服务端接口

| 接口/Hook | 输入与输出 | 所有权 |
| --- | --- | --- |
| Config Adapter | manifest、字段验证、规范化的 publicConfig/secret 引用 | 供应商字段与连接范围 |
| inspect(context) | ProviderInspection：scope、状态、观察时间/版本、覆盖范围、methods、issues/actions | 有限观察，不表示真实登录通过 |
| describeMethod(context, methodKey) | 内部 driverKey/methodKind/mode/publicConfig，或 null | 执行支持，不由平台按供应商名称推导 |
| checkRuntime(connection) | passed / needs_setup / unknown 与原因 | 当前执行配置检查 |
| describePublicMethod(connection, context) | 安全的公开方法，或 null | 面向 API/SDK 的展示与交互描述 |
| Driver.begin | redirect/form/custom-ui、事务状态与公开描述 | 供应商认证的开始 |
| Driver.complete / invoke | 服务端核验身份或安全的下一步 form/data/challenge | 普通完成或供应商自主动作 |
| 身份证明与账号安全 Hook | 已部署 Driver 核验额外证明、按需读取当前账号安全状态 | 不让目录自声明扩大信任 |
| 可选 settings | 安全摘要、预期版本、固定来源的设置操作 | 不要求所有插件有管理 API |

Driver 必须提供 begin，及 complete 或 invoke。action-form/custom-ui 可只提供 invoke；不能为满足旧文档增加假的 complete。具体签名以导出类型为准。

## 目录与公开描述

`methodKey` 在一个供应商实例内唯一；平台导入后生成稳定 `connectionKey`。检查目录与项目公开目录分开：前者包含观察事实，后者只包含该 Realm 已发布且可执行的路径。

```ts
interface ProviderPublicMethod {
  kind: string;
  slug: string;
  name: string;
  icon: string;
  logo?: { url: string; darkUrl?: string };
  mode: 'form' | 'redirect' | 'custom-ui';
  ui?: { componentKey: string };
  form?: AuthFormSchema;
  challenge?: AuthChallengeSchema;
  credentialRequest?: NativeCredentialRequestDescriptor;
}
```

平台补 connectionKey、项目名称和排序。kind/slug/name/icon 用于选择与展示，不作为身份证明；内部 driverKey、供应商 token、密码和私有状态不进入公开目录。原生 credentialRequest 是自己的密码 Policy 描述，不是第四种 mode。

Inspection 必须报告 scope、connectionStatus、observedAt/validUntil、configRevision、coverage、methods、issues/actions。listed 由插件决定；部分目录未列出某项不等于关闭。自称可执行仍需实际部署 Registry/allowlist 校验。

## 按需检查与发布

- GET inspection 复用有效快照；首次/过期执行有界检查，POST inspect 显式重查。
- 能力就绪、本地许可、执行配置与项目发布分别处理；真实试登录是可选开发验收。
- 明确且匹配范围的禁用证据阻止新登录；网络/管理 API 失败不自动证明关闭，也不单独停止独立有效的 Runtime。
- 名称/观察时间不改变执行指纹；来源范围不可在已有身份上重解释。执行/信任配置变化使旧事务失效。
- Supabase 消费已有项目 URL 和公共 Key，公开 settings 只说明开关；Auth0/OIDC 的 Discovery/JWKS 只说明协议能力。供应商缺项通过插件官方入口配置。

## 认证与安全交接

平台固定 Realm、Domain、Connection、配置版本、state/nonce 等上下文。Driver 核验供应商协议与本次方法，额外联系证明需满足部署能力和 Domain 策略。RCAM 按稳定主体/锚点/正式别名归属；只有平台签业务会话。

自定义组件和 form actions 使用 invoke/finish：组件只给完成票据，SDK 私有保存事务 owner，后台消费票据并重新核验来源。成功以平台 Session 查询为准。详见 [三种模式](AUTH_LOGIN_MODES_DESIGN.md)。

有账号安全能力的来源在签发、验证和刷新时校验当前版本；不具备能力的来源不能冒充已观察到上游全部撤销状态。目录和前端组件不能直接改变用户或平台 Session。

## 注册与组件扩展

仅加载部署允许的代码、固定 Runtime 协议和通过相应 conformance 的能力；不从数据库下载执行包、远程 JS 或未受控地址。Config/Inspection、Runtime、可选管理能力可以组合，不强制实现用不到的管理 OAuth。

Core支持启动时通过 `MOSAIC_AUTH_PROVIDER_MF` 选择Node MF扩展，格式为JSON数组：

```json
[{"providerKind":"company-auth","driverKey":"company-auth","entry":"https://internal.example.test/company-auth/mf-manifest.json","expose":"./provider"}]
```

该值由部署者提供并在重启后生效，不由Connection、普通MF配置或浏览器请求选择代码。未配置时不加载扩展。地址必须是无凭据/查询参数的HTTP(S)地址。每个导出提供 `createProviderExtension()`，返回 `{extension, fixture}`；本入口首版只接入一个匹配部署选择的Runtime Driver及完整Config/Inspection适配器，不接入额外Driver、管理或Probe能力，也不替换内置同名Driver。上限16个选择，重复/不匹配/不完整导出启动失败。

`fixture`采用现有 `runProviderConformanceSuite` 输入，必须包含成功、过期和重放场景。启动执行同一suite后分别注册Runtime与配置适配器；factory/suite有超时。这是部署代码的接入检查，不证明任意第三方代码安全或真实上游已可用；开发者仍需完成独立验收。Driver.complete接收平台已校验并展开的表单字段（不是HTTP的values外层），返回身份继续经过当前事务、目录准入、稳定userId和Session签发/撤销流程。运行SDK不会依据Connection内的URL下载认证代码。

后台组件由 `admin.panelKey` 等部署元数据与本地注册表加载；通知仅触发固定来源的服务端重读。登录 custom-ui 使用自己的 componentKey 注册表，不与后台组件或供应商管理授权混为一谈。接口与示例见 [管理组件](AUTH_PROVIDER_ADMIN_COMPONENTS.md)、[登录模式](AUTH_LOGIN_MODES_DESIGN.md)。

Mosaic后台的结构化管理字段使用[Onboarding契约](../packages/auth-provider-contract/src/onboarding.ts)。插件可在manifest、字段及自有settings方式描述上声明`i18n[locale]`，包含适用的`displayName`、`name`、`label`、`help`。父界面只选择描述性文本，不据此替换字段key、类型、必填/只读规则或运行配置；缺失语言采用插件默认文本。内置接入插件和Better Auth管理描述提供中英。管理员填写的来源名称、项目名称和公开按钮名称保持原值。

旧 OAuth/上游写入及三交互草案在 [历史计划](history/retired-changes)，未完成增强见 [TASKS](../TASKS.md)。
