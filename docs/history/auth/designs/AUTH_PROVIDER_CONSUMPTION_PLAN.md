# 认证供应商消费：开发方案

日期：2026-10-02。状态：插件/探测与后台已实施，真实外部认证验收待完成。实施基线：main `767184b`；实际结果见 [验收记录](../records/AUTH_PROVIDER_CONSUMPTION_ACCEPTANCE_2026-10-02.md)。

目标：**插件负责供应商接入、探测和认证执行；平台消费统一结果，负责登录路径、项目发布、账号归属和业务 Session。首期使用已有供应商配置，缺项由插件引导到供应商后台处理。**

技术设计：[design](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/design.md)。执行与验收：[tasks](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/tasks.md)。四项行为规范位于 [specs](../../../../openspec/changes/archive/2026-10-04-auth-provider-probe-consumption/specs)。

## 1. 当前实现如何处理

| 现有部分 | 处理 |
| --- | --- |
| Supabase Runtime Settings Probe | 复用，补齐范围/能力表达、有效公共 Key 类型和显式刷新 |
| OIDC、Supabase Google PKCE Driver | 作为插件内部实现复用，保留严格身份核验 |
| Credential Store、身份目录、Session、Realm Binding | 复用平台模型与安全设施，不另建认证体系 |
| React 插件注册表与现有字段控件 | 复用，允许只有接入/检查能力的插件 |
| 来源编排中的 Supabase 分支、kind→Driver 推导和供应商错误文案 | 收回插件，由平台调用统一检查/方法描述 |
| 管理 OAuth、Google 上游编辑、回调自动写入、Key 自动创建 | 退出首期默认路由/装配/界面，未来管理增强单独推进 |
| SDK/Auth UI/Portal | 继续消费平台方式；验证多路径、SSR、Session 的必要回归 |

当前不是从零开发。主要改动在插件登记、状态编排与界面，不重写已验证的认证协议和账号模型。

## 2. 边界

| 插件负责 | 平台负责 |
| --- | --- |
| 当前供应商项目/应用范围、字段校验与规范化 | 平台项目/Realm、实例权限和身份范围约束 |
| 公开探测、方法目录、缺项、诊断及官方配置入口 | 安全快照、部署能力交叉校验和最终准入 |
| 运行方法配置、实际认证与供应商证明核验 | 一次性事务、真实试登录记录、RCAM 与业务 Session |
| 接入 React 组件与供应商特有说明 | 统一容器、本地启停/排序、项目发布与操作记录 |

管理授权方式不是平台业务概念；当前阶段没有管理 API 前提。插件不能直接修改平台用户、归属、Session 或发布结果。组件通知只触发服务端重新检查。

## 3. 首期两种供应商

### Supabase

填写项目地址和有效公共客户端 Key。插件读取 `/auth/v1/settings`，返回已有认证开关和已知范围。现代 Publishable Key 优先；当前供应商仍有效的 anon 公共 Key 可以使用，拒绝 service_role/secret/signing secret。新字段和全部仓库调用方同步调整，不增加旧字段别名。

上游第三方配置仍在 Supabase；插件提供当前项目后台入口和平台固定 callback。能力目录展示已开启方式；跳转型第三方统一采用 `redirect` 交互，只有对应 Runtime 和配置检查通过后才能发布；试登录是可选验收。邮箱/手机号等输入或 challenge 方式按各自 Runtime 接入。公开开关不能证明 Secret、邮件流程或回调有效，建议开发者自行进行真实试登录。

### Auth0

填写现有运行应用配置。插件做 OIDC Discovery/JWKS 检查，默认使用托管入口。OIDC metadata 不能保证列出内部全部 Connection，目录应标明部分/未知；已明确配置 Google Connection 时逐条验证，不凭 hint 推导身份或猜测开关。

无需 M2M 管理凭据即可尝试托管认证。其它上游配置通过插件引导到 Auth0 后台。

### Better Auth

复用已有独立服务、托管 OIDC 和邮箱密码试点，作为同一插件边界的回归对象。Google 配置与 Runtime 后续独立实施；本轮不扩展新的 Google 直连。

## 4. 接口与界面

- 复用来源创建/配置、方法导入、试登录、项目发布和 C 端认证接口。
- 新增统一 `GET .../integrations/:key/inspection` 与 `POST .../:key/inspect`；前者使用有效快照，首次/过期执行有界探测，后者显式重查。
- `GET .../:key/methods` 使用同一探测结果并添加平台管控状态；旧管理 `rediscover` 调用同步替换，不保留委托别名。
- 来源详情收敛为「登录方式 / 接入与检查 / 检查记录」，具体表单与缺项解释来自插件；项目发布保持独立。
- C 端只获取平台已发布、满足准入的方式，无需知道管理凭据或供应商控制台配置。

探测通过、真实登录通过、平台已发布分别记录。刷新时间和显示名称不改变执行指纹；公开探测无法发现的上游秘密变化不宣称已被观测。探测失败不清空身份/历史目录，也不单独停止独立有效的已发布 Runtime。

## 5. 实施顺序与验收

| 阶段 | 工作 | 通过标准 |
| --- | --- | --- |
| 1 | 统一契约和部署登记 | 第三方 fixture 无平台供应商分支即可接入；秘密/越权结果拒绝 |
| 2 | Supabase、Auth0 插件探测 | 无管理凭据可检查；未知与未支持准确；认证验证没有弱化 |
| 3 | 来源/目录/导入/准入编排 | CLI 能保存、刷新、导入；旧默认管理请求退出；重复路径复用 |
| 4 | 后台插件接入 | 缺项引导可用；无重复上游配置；服务端重读驱动状态 |
| 5 | 当前 dev 的真实认证与消费 | Probe→可选试登录→发布→SDK/UI→Session→退出/停用有实际证据 |

完整任务共 16 项，每项含验收标准。先实现 1→2→3 后端小闭环，再接 4 的界面。CLI 沿用通用 API 调用；浏览器外部授权有必要人工动作，fixture 不能代替真实外部通过。没有新 CI、测试环境或专用场景引擎。

当前用户已提供当前 Supabase 的 URL/anon Key；CLI 已通过新接口加密保存并完成真实 Probe，无需管理 OAuth。Key 值未进入文档或对话。真实验收仍需供应商允许带 state 的平台 callback。Supabase Google 对 RS256/ES256 使用固定项目 JWKS，HS256 按官方安全边界调固定 Auth `/user` 验证服务器 PKCE 交换所得 Token；不要求 signing secret，不把非对称验签失败回退到另一算法。当前 Auth0 托管/Better Auth/Native 会话已通过，Supabase 在用户修正上游白名单后也完成真实试登录、发布与 Portal 会话/管控验收。缺项如实记录。

## 6. 数据、文档与旧任务

预计没有新表，复用现有 JSON 快照与凭据引用；必要结构修改只能通过统一 TypeORM 迁移。无需照顾本地旧接口/测试数据，不添加回填或字段转换。实际清理先盘点 auth 来源/路径/用户引用，限定范围并记录影响，不能重置 Setup 或业务数据。

`auth-provider-extension-protocol` 与 `auth-provider-management-panels` 的已实施项及真实历史证据保留，管理生命周期/上游写入剩余项暂缓，不能勾选为完成或自动归档。当前实现文档仍描述现状，本方案描述后续目标；实施结束再同步正式架构和主规范。

资料：[Supabase settings](https://github.com/supabase/auth/blob/master/internal/api/settings.go)、[公共 API Key 类型](https://supabase.com/docs/guides/getting-started/api-keys)、[Auth0 OIDC Discovery](https://auth0.com/docs/get-started/applications/configure-applications-with-oidc-discovery)。
