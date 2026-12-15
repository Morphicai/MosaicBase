# Design

## Context

| 检查对象 | 已确认 |
|---|---|
| Supabase MCP | Trellis 可读取测试项目 `qdvtbohwmenyevootyhc`（`baibian_development`）、项目 URL 和公共 Key。当前工具目录有项目、SQL 和 Edge Functions 操作，Auth Provider 与回调白名单需要 Supabase Dashboard。 |
| Supabase 实际运行 | 公开 Auth settings 显示 Google、Apple、Microsoft、Kakao、邮箱、手机号和匿名方式已启用。Google 授权入口返回 302 至 Google。这只覆盖发起授权，实际账户认证和 Mosaic 回调待验收。 |
| Mosaic MCP | 营销页部署 23 健康。工具和模型目录提供 CMS、站点与应用交付能力。认证来源及 Realm 配置目前由需要超级管理员的 Admin 控制面提供。dev `default-client` 公共配置返回空的 `methods`。 |
| 回归基线 | 六组定向测试共 54 项通过，覆盖探测、Google、通用社交登录和邮箱密码。历史上的 [Google 真实登录记录](../../../../docs/history/auth/records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md#supabase-真实会话结果) 已验证回跳、刷新同一用户、暂停后保留现有会话与退出。[Apple 发布记录](../../../../docs/history/auth/records/AUTH_PROJECT_PUBLICATION_ACCEPTANCE_2026-10-03.md#当前-dev-的自动闭环) 验证了绑定持久化及 API、SDK、SSR 和 Portal 的发布可见性。 |

## Goals / Non-Goals

- 在现有 Mosaic MCP 上提供可复用的认证配置入口，以 Supabase 完成接入、探测、隔离 Realm 配置、发布和回退。
- 首轮产品验收使用一个真实 Google 账号，证明 MCP 配置能被当前部署的认证运行时消费。其他登录方式按已有证据记录；项目已开启的方式只有完成真实登录才记为通过。
- 管理端 SSO、供应商秘密管理、Morphix 生产切流和 C 端 OIDC 签发由各自的变更承接。

## Decisions

### 授权和控制面

同一个 `/mcp` 提供 `platform:auth:read` 与 `platform:auth:write` 的 OAuth 同意。每次调用与 Admin 一样实时校验超级管理员资格。认证工具复用来源配置、方法探测、导入与 Realm 绑定服务。错误和审计只返回允许公开的字段。

### 工具与操作边界

首版提供以下五个操作。供应商选择和字段约束来自已部署的适配器。登记入口使用 `providerKind` 与对应的公开配置字段，首版开放 hosted Supabase。以后开放其他供应商时沿用现有工具和适配器注册表。

| 操作 | 规划入口 | 关键行为 |
|---|---|---|
| 回读配置 | `auth_list_setup` | 按来源或 Realm 读取有界的配置、可用适配器字段描述、固定回调与最近一次检查结果。 |
| 登记或复用来源 | `auth_register_source` | 根据 `providerKind` 校验字段。Hosted Supabase 接收项目 ref 和公共客户端 Key，生成项目地址和平台回调。同项目和回调匹配到多个来源时，返回候选供显式选择。 |
| 主动探测 | `auth_probe_source` | 针对一个来源执行适配器检查，区分上游开关、部署支持和已有真实登录证据。 |
| 创建隔离入口 | `auth_create_client_realm` | 为测试建立独立身份域及 C 端 Realm，复用相同身份域和 Realm 时校验归属。 |
| 设置绑定 | `auth_set_method_publication` | 显式指定来源、方式和目标 Realm。操作为启用、暂停或停用并撤销该绑定的会话。结果可回读。 |

Hosted Supabase 只接受 publishable 或 anon Key。来源凭据由现有服务保存，响应和审计只返回配置状态。需要私密凭据的适配器沿用 Admin 或已有的受保护登记入口。回调由控制面依据固定公开地址提供。

回读工具按选择范围读取已有记录和快照。Admin 的全量汇总和方法目录可能触发检查，MCP 只复用其控制面规则和已有事实。外部探测由主动探测工具触发。发布以适配器的当前配置和已有检查有效期为准；检查缺失、过期或与来源配置不一致时，提示先探测再发布。

来源以供应商、项目和固定回调识别。发布以来源、方式和目标 Realm 识别，重试时能找回尚未绑定的方式，保持单一方式与绑定。部分失败时回读并继续未完成步骤。停用并撤销的重放应复用同一次结果；如果目标绑定已被后续操作修改，旧请求返回冲突。

通用性通过第二种已注册适配器的字段与校验契约测试证明，真实浏览器验收仍集中在指定 Supabase 项目。

### 集成顺序

1. 用 Supabase MCP 确认项目并取得公共 Key，用 Mosaic MCP 连接、探测和发布 Google 到隔离 Realm。保持默认站点的登录方式不变。
2. 从显式使用隔离 Realm 的浏览器验收入口调用官方 Auth SDK，完成一次 Google 登录。优先复用可选 Realm 的测试入口；当前默认站点和营销页按应用配置选择 Realm。回调后读取可信用户并核对会话所属 Realm。再通过 MCP 暂停该测试绑定，回读它已从公开方法中移除，并比对默认 Realm 的配置。只有回跳缺失时才在 Supabase Auth URL Configuration 补充精确规则。真实授权由测试账号本人完成。
3. 后续单独交付 Mosaic 的 C 端 OIDC 签发。Supabase 安装 Mosaic 自定义 Provider 后，用已有关联的测试用户从 Morphix 走新入口，确认原 Supabase UUID、业务数据访问和退出行为。Mosaic 现有 MCP OAuth 主要面向管理账号与 MCP scopes，这一步依赖独立的 C 端签发和回调配置。

### 验收证据的复用

- **已有公共流程**：Google 授权交换及 Mosaic 会话刷新、退出、暂停的真实证据可直接引用。Apple 记录证明的是发布及可见性。用已有自动化用例守住受影响的会话逻辑。
- **本次新增验收**：验证 MCP scope 与实时权限、同一配置重试和部分失败恢复、发布影响范围及回读。真实浏览器仅验证通过 MCP 新建的绑定可以完成 Google 回调，并得到目标 Realm 的有效会话。
- **补测条件**：实际修改会话生命周期、供应商驱动或回调协议时，补测受影响的路径。其他第三方登录按本次交付范围取证，已有探测结果不提升为真实登录通过。

## Risks / Trade-offs

- 供应商开关和 302 只能证明授权入口存在。真实回跳、会话和数据访问分别验收。
- 回调成功后，SDK 仍会核对会话 Realm。验收入口和服务端会话读取必须使用同一个隔离 Realm，默认站点继续使用既有登录域。
- 旧账号关联不能只按邮箱同值推断。已有账号的业务归属用原 Supabase UUID 校验。后续从方案 A 切换到自定义 API Provider 时，应验证新来源仍映射到同一 Mosaic 用户。
