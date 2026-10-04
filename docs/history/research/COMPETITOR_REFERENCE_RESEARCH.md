# Optimus CMS 竞品与架构参考调研

> 状态：已完成，作为架构决策参考，不是产品选型清单
>
> 调研日期：2026-09-13
>
> 适用范围：Optimus/Morphix CMS 的平台基座、Gateway、子应用、基础能力、低代码和部署模型

## 1. 调研结论

没有一个产品完整覆盖 Optimus CMS 的目标。Optimus 不是单纯的 CMS、BaaS、API Gateway
或 PaaS，而是：

> **以统一 Gateway 为安全边界，以 Manifest 为应用契约，以 Permission 为授权控制，
> 以 Capability 为基础能力，以子应用承载业务的可治理业务应用平台。**

因此采用“分层参考”而不是寻找一个全包竞品：

```text
Directus / Payload        → CMS、数据模型、插件和开发者扩展
Appwrite / Supabase       → Auth、Storage、Database、Realtime 等基础能力
Saleor / Shopify          → App Manifest、Scope、应用授权和事件扩展
Backstage                 → Plugin、Extension、Route Reference、SDK 组织方式
Kong / APISIX             → Gateway、Route、Service、Plugin、流量治理
Keycloak                  → OIDC、OAuth2、身份 Provider 和 Service Identity
Render                    → Service、Worker、Private Network、Deployment Blueprint
Appsmith / Retool         → 运营后台低代码
Plasmic / Builder.io      → C 端可视化页面和 AI 页面生成
```

调研结果不会推翻当前架构。它确认当前应保留 Optimus 的核心契约，同时把成熟的基础设施
放到 Provider/Adapter 后面。

## 2. Optimus 的目标边界

```text
┌─────────────────────────────────────┐
│ Experience Plane                    │
│ Admin / C 端 / Microfrontend / Lowcode│
└─────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────┐
│ Gateway Plane                       │
│ Scope Routing / Auth / Context       │
│ Public / Admin / Internal / Anonymous│
└─────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────┐
│ Application Plane                   │
│ Order / Marketing / Partner / Apps  │
│ Manifest / Route / Permission       │
└─────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────┐
│ Capability Plane                    │
│ Auth / Storage / DB / Collection    │
│ Event / Notification / Payment      │
└─────────────────────────────────────┘
                  ↓
┌─────────────────────────────────────┐
│ Infrastructure Plane                │
│ MySQL / PostgreSQL / MinIO / Runtime│
│ Deployment / Secrets / Observability│
└─────────────────────────────────────┘
```

竞品通常只覆盖其中一到两层。平台的核心价值不是把每一层都重新实现，而是保证层与层之间
的契约、身份、权限、数据边界和审计链路由 Optimus 统一控制。

## 3. 竞品分层分析

### 3.1 Directus：数据驱动 CMS 参考

Directus 将数据库、数据引擎、访问控制、REST/GraphQL API 和 Data Studio 组合在一起，
并通过扩展机制增加模块。[Directus Architecture](https://docs.directus.io/getting-started/architecture)

**可借鉴：**

- 数据模型与管理后台联动；
- 角色、权限和条件规则；
- 扩展、Flow 和自动化；
- 用平台统一呈现数据和文件。

**不直接采用：**

- 不让订单、积分、奖励退化成动态 CRUD；
- 不让业务团队直接拥有跨域数据库访问权；
- 不以数据库结构代替领域服务和业务规则；
- 不让 Directus 成为 Optimus 的第二个平台核心。

Directus 适合作为 Collection、Content 和后台数据管理的参考，不适合作为奖励账本、
支付状态或跨服务一致性的事实源。

### 3.2 Appwrite：Backend Capability 参考

Appwrite 提供 Authentication、Databases、Functions、Storage、Messaging 和 Realtime 等
基础能力。其数据库、表、行、Bucket 和文件都可以配置资源权限。[Appwrite Documentation](https://appwrite.io/docs)
 [Appwrite Databases](https://appwrite.io/docs/products/databases)
 [Appwrite Permissions](https://appwrite.io/docs/advanced/security/permissions)

**可借鉴：**

```text
平台统一提供能力
应用通过 SDK/API 消费能力
资源访问由平台统一裁决
```

**在 Optimus 中的落地：**

```text
AuthProvider
StorageProvider
DatabaseProvider
CollectionRuntime
EventProvider
NotificationProvider
```

**不直接采用：**

- 不让应用绕过 Gateway 直接连接数据库或文件存储；
- 不把 Appwrite/Supabase 的用户、权限和数据自动设为 Optimus 事实源；
- 不为了“功能齐全”提前引入完整 BaaS。

### 3.3 Payload CMS：Code-first Plugin 参考

Payload 通过代码配置 Collections、Globals、Fields、Hooks、Access Control 和 Plugins，
Plugin 可以注入数据模型、Endpoint、Hook 和 Admin UI。[Payload Plugins](https://payloadcms.com/docs/plugins/overview)
 [Payload Concepts](https://payloadcms.com/docs/getting-started/concepts)

**可借鉴：**

- 子应用用代码声明能力；
- Plugin/Module 作为可复用包；
- Hook 作为生命周期扩展点；
- 字段级和操作级访问控制；
- TypeScript 类型参与契约校验。

**在 Optimus 中的落地：**

```ts
defineApp({
  appId: "marketing",
  scope: "marketing",
  permissions: ["marketing.activity.read"],
  capabilities: ["platform.points.grant"],
  register(router) {
    router.get("/activities", listActivities);
  },
});
```

子应用只负责自己的本地路由。平台分配 Scope 后，Gateway 自动形成：

```text
本地路由：/activities
Public API：/api/marketing/activities
Admin API：/admin/marketing/activities
```

Manifest 不列出每一个业务路由，业务路由的事实来源仍然是代码中的 Controller/Router。

### 3.4 Saleor：App Manifest 和应用授权参考

Saleor 的 App Manifest 描述应用身份、版本、权限、Webhook 和 Dashboard Extension；应用
权限来自 Manifest，并存储在平台的 App 对象中，安装后仍可由平台修改。[Saleor App Manifest](https://docs.saleor.io/developer/extending/apps/architecture/manifest)
 [Saleor App Permissions](https://docs.saleor.io/developer/extending/apps/architecture/app-permissions)

Saleor 还区分 User Scope 和 App Scope：前者代表当前用户权限，后者代表应用服务端权限，
并要求 App Token 只在服务端使用。[Saleor Communicating with Apps](https://docs.saleor.io/developer/extending/apps/architecture/communication-between-app-and-saleor)

**直接采用的原则：**

```text
Declared Permission  → 应用声明过的权限
Granted Permission   → 平台实际授予的权限
Effective Permission  → 当前用户或服务实际生效的权限
```

这与 Optimus 的 Permission Declaration、Role Grant、Service Grant 完全兼容。

**不直接采用：**

- 不把平台核心数据全部交给外部应用；
- 不把服务 Token 暴露到浏览器；
- 不因为应用声明了权限就自动获得权限。

### 3.5 Shopify：Scope 申请与授予参考

Shopify 将应用权限分为 required scopes 和 optional scopes。应用可以声明权限，但实际
授予需要经过平台或商家批准。[Shopify Manage Access Scopes](https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes)

这验证了 Optimus 的授权流程：

```text
子应用声明权限
      ↓
平台登记并审核
      ↓
管理员将权限授予角色或应用
      ↓
用户获得角色权限 / 服务获得 Service Grant
      ↓
Gateway 与业务服务共同校验
```

权限声明与权限授予必须分离。应用不能通过修改自己的 Manifest 给自己提权。

### 3.6 Backstage：Plugin 和 Extension 组织参考

Backstage 将功能组织为 Plugin、Extension、Route、Utility API 和前后端包。Plugin 可以
独立提供页面、导航、API 和扩展点。[Backstage Frontend Plugins](https://backstage.io/docs/frontend-system/architecture/plugins/)
 [Backstage Frontend System Architecture](https://backstage.io/docs/frontend-system/architecture/)

**可借鉴：**

- 每个子应用拥有稳定的 `appId/pluginId`；
- 前端、后端和共享契约可以拆成包；
- 能力通过 SDK 和 Utility API 暴露；
- 路由与具体 URL 可以间接绑定；
- 应用组合由平台控制。

**边界：**

Backstage 主要是内部开发者门户，不能直接替代 Optimus 的 C 端业务应用运行时、统一
Gateway 或业务账本。

### 3.7 Render：Deployment Plane 参考

Render 将 Web Service、Static Site、Private Service、Background Worker、Cron Job、
Workflow 和托管数据库作为运行单元，并通过 Blueprint 用配置文件管理相互关联的资源。
[Render Service Types](https://render.com/docs/service-types)
 [Render Blueprints](https://render.com/docs/infrastructure-as-code)

**可借鉴：**

- 服务、Worker、定时任务的部署对象模型；
- Private Service 和内部网络；
- 健康检查、日志、环境变量和回滚；
- Deployment Blueprint 作为部署事实源。

**关键架构结论：**

```text
Application Manifest  ≠  Deployment Blueprint  ≠  Runtime Registry
```

Application Manifest 描述应用是什么，Deployment Blueprint 描述应用如何运行，Runtime
Registry 描述当前运行在哪。三者不能混成一份配置。

### 3.8 Kong / APISIX：Gateway Plane 参考

Kong 使用 Service 和 Route 组合暴露后端服务，并允许插件按全局、Service、Route、Consumer
等范围应用。[Kong Routes](https://docs.konghq.com/gateway/latest/key-concepts/routes/)
 [Kong Plugins](https://docs.konghq.com/gateway/latest/kong-plugins/)

**可借鉴：**

- Route → Service → Upstream 的解析方式；
- Gateway 层统一认证、限流、转换和日志；
- 插件按不同资源范围应用；
- Gateway Runtime 可以替换底层实现。

**当前决策：**

```text
Optimus Gateway Contract
          ↓
当前实现：optimus-api
          ↓
未来可选：Kong / APISIX / Envoy
```

当前不直接引入 Kong/APISIX 替换 `optimus-api`，因为 Optimus Gateway 还需要理解 App、
Scope、Plane、Permission、Gateway Context 和平台审计。

### 3.9 Keycloak：认证 Provider 参考

Keycloak 支持 OAuth2、OpenID Connect 和 SAML，并通过 Client、Realm 和标准协议保护应用
与服务。[Keycloak Securing Applications](https://www.keycloak.org/securing-apps/overview)

**在 Optimus 中的定位：**

```text
Keycloak / OIDC Provider
          ↓
AuthProvider
          ↓
Optimus Identity Directory
          ↓
Optimus Authorization
```

认证 Provider 只负责验证身份，不能直接决定 Optimus 的业务权限。管理员身份和 C 端身份
仍然需要保持独立的 Realm、Session、Audience 和权限链路。

### 3.10 Appsmith / Retool：运营低代码参考

Appsmith 和 Retool 适合快速构建后台、Dashboard、数据操作页面、Workflow 和 AI 辅助应用。
[Appsmith Documentation](https://docs.appsmith.com/)
 [Retool Documentation](https://docs.retool.com/)

**可借鉴：**

- 拖拽页面和组件组合；
- Action 和数据绑定；
- 页面、应用和角色级权限；
- 运营人员快速构建内部工具。

**Optimus 的安全约束：**

```text
页面组件
    ↓
受控 Action
    ↓
Optimus SDK / Gateway
    ↓
Permission Check
    ↓
业务服务
```

低代码页面不能直接连接 MySQL，不能保存 Service Token，不能调用未授权的外部 URL。

### 3.11 Plasmic / Builder.io：页面生成参考

Plasmic 支持可视化页面、组件、数据绑定和嵌入现有应用；Builder.io 的 Visual Copilot 可以
基于自定义组件生成页面并绑定数据。[Plasmic Developers](https://www.plasmic.app/developers)
 [Builder Visual Editor AI](https://www.builder.io/c/docs/visual-editor-ai-connect-data)

**可借鉴：**

- Component Registry；
- 组件白名单；
- Page Schema；
- 数据绑定；
- AI 生成待审核页面草稿；
- 页面编辑器和运行时分离。

**Optimus 的最终约束：**

```text
运营/AI
    ↓ 生成
Page Schema Draft
    ↓ 校验
Schema + Permission + Action Policy
    ↓ 发布
C 端 Renderer
    ↓ 请求
统一 Gateway
```

AI 不能直接修改生产数据、注册任意 API、注入密钥或绕过 Gateway。

## 4. 采用分级

### 4.1 可以直接使用或接入

| 能力 | 第一候选 | 接入方式 |
|---|---|---|
| 认证 | Local Auth、Generic OIDC、Keycloak | `AuthProvider` |
| 对象存储 | MinIO、RustFS、S3、R2、OSS、COS | `StorageProvider` |
| 数据库 | MySQL、PostgreSQL、SQLite | `DatabaseProvider` |
| C 端低代码 | Alibaba Lowcode Engine | `PageEditor/PageRenderer` |
| 监控审计 | OpenTelemetry、Sentry、Prometheus | `ObservabilityProvider` |
| 部署 | Docker、Kubernetes、Render | `DeploymentProvider` |

### 4.2 通过适配器接入

| 对象 | 原因 |
|---|---|
| Kong/APISIX | 可作为 Gateway Runtime，但必须服从 Optimus Gateway Contract |
| Supabase Auth/Storage | 可以作为 Provider，但不能自动成为 Optimus 身份和数据事实源 |
| Oso/Casbin 等授权引擎 | 可以作为内部 Policy Engine，但 `@optimus/permission` 保持平台契约和调用入口 |
| Plasmic/Builder.io | 可以作为页面编辑或生成器，但页面运行时和 Action 由 Optimus 控制 |
| Render | 可以作为 Deployment Provider，不承担 Optimus 的业务权限和数据治理 |

### 4.3 只做架构参考

```text
Directus
Appwrite
Payload
Saleor
Shopify App Model
Backstage
Appsmith
Retool
```

这些产品各自拥有完整的平台假设。当前不应将多个完整平台同时嵌入 Optimus，否则会形成
多套用户、权限、数据、API 和 Admin UI 事实源。

## 5. 必须由 Optimus 自己掌握的核心

以下内容不能交给竞品或 Provider 决定：

```text
Application Manifest
Manifest Version
Application Registry
Scope 分配
Public/Admin/Internal/Anonymous Plane
User Token 与 Service Token
Permission Declaration / Grant / Effective Permission
Gateway Context
数据归属与隔离规则
积分、奖励、订单和支付账本
幂等、对账和补偿
审计日志
子应用 SDK
子应用生命周期
```

这些是 Optimus 的平台契约和安全边界。

## 6. 对当前路线图的影响

### 不需要推翻的部分

- `optimus-api` 继续作为当前 Gateway；
- Gateway 按 Scope 自动分配公共、管理和内部入口；
- 子应用自己决定本地路由；
- Manifest 不手动列出所有路由；
- `@optimus/permission` 作为平台权限入口；
- L2 服务使用独立数据库并通过 Gateway/Service Client 通讯；
- 低代码和 C 端页面只能通过受控 Action 访问业务能力。

### 需要继续补齐的部分

1. Manifest v1、版本、指纹、兼容性和失败状态；
2. Application Registry 与 Runtime Registry 的边界；
3. Auth/Storage/Database/Deployment Provider SPI；
4. Service Token 轮换和生产密钥管理；
5. Event Delivery、重试、Dead Letter 和消费游标；
6. 统一 SDK、契约测试和 CI 扫描；
7. Page Schema、Action Registry 和 AI 生成安全校验；
8. Deployment Blueprint、构建、部署、健康检查和回滚。

## 7. 下一步验证案例

使用一个“拉新邀请获得积分”的营销活动验证基座，而不是继续堆砌独立业务功能：

```text
C 端用户发起邀请
        ↓
marketing 子应用经 Gateway 接收
        ↓
平台身份识别与活动权限校验
        ↓
活动规则判断邀请是否有效
        ↓
奖励服务通过 Service Grant 发放积分
        ↓
积分账本记录唯一业务事件和幂等键
        ↓
用户消费积分
        ↓
积分流水、奖励流水和活动数据对账
```

该案例需要一次性验证：

- 子应用 Manifest 和 Scope；
- Public/Admin/Internal 路由；
- User Token 和 Service Token；
- 角色权限和按钮权限；
- 业务数据库隔离；
- 规则判断不能由客户端伪造；
- 奖励发放幂等；
- 积分账本和对账；
- 事件和审计追踪；
- C 端与管理端协同。

## 8. 选型原则

1. **先定义 Optimus Contract，再选择 Provider。**
2. **平台核心只保留业务无关、跨应用且需要统一治理的能力。**
3. **成熟基础设施优先复用，不重复造数据库、对象存储、OIDC 和监控。**
4. **竞品的完整平台不能叠加成为多个事实源。**
5. **所有低代码、AI 和外部应用都必须通过 Gateway 和 Permission。**
6. **Provider 可以替换，但 Manifest、Scope、Permission、Audit 和 Ledger 不能漂移。**
7. **任何“直接连接数据库”“绕过 Gateway”“客户端持有 Service Token”的方案不予采用。**

## 9. 官方资料

- [Directus Architecture](https://docs.directus.io/getting-started/architecture)
- [Appwrite Documentation](https://appwrite.io/docs)
- [Appwrite Permissions](https://appwrite.io/docs/advanced/security/permissions)
- [Payload Plugins](https://payloadcms.com/docs/plugins/overview)
- [Saleor App Manifest](https://docs.saleor.io/developer/extending/apps/architecture/manifest)
- [Saleor App Permissions](https://docs.saleor.io/developer/extending/apps/architecture/app-permissions)
- [Saleor Communicating with Apps](https://docs.saleor.io/developer/extending/apps/architecture/communication-between-app-and-saleor)
- [Shopify Manage Access Scopes](https://shopify.dev/docs/apps/build/authentication-authorization/manage-access-scopes)
- [Backstage Frontend Plugins](https://backstage.io/docs/frontend-system/architecture/plugins/)
- [Render Service Types](https://render.com/docs/service-types)
- [Render Blueprints](https://render.com/docs/infrastructure-as-code)
- [Kong Routes](https://docs.konghq.com/gateway/latest/key-concepts/routes/)
- [Kong Plugins](https://docs.konghq.com/gateway/latest/kong-plugins/)
- [Keycloak Securing Applications](https://www.keycloak.org/securing-apps/overview)
- [Appsmith Documentation](https://docs.appsmith.com/)
- [Retool Documentation](https://docs.retool.com/)
- [Plasmic Developers](https://www.plasmic.app/developers)
- [Builder Visual Editor AI](https://www.builder.io/c/docs/visual-editor-ai-connect-data)

## 10. 补充调研（2026-09-21）

### 10.1 Foundel — SaaS 基础设施后端（AI-Built Products 定位）

[foundel.dev](https://foundel.dev/en)，定位是"给 AI 生成的 SaaS 产品提供后端基础设施"：
Auth、组织/团队、计费、角色权限打包成一套托管服务，配一条安装命令让 AI（Vibe Coding
场景）直接把这些能力接进业务代码，用户在 Foundel 控制台里配置用户/团队/角色/计费，
不写后端代码。按 Team Member / Active Subscription / Request / Operation 阶梯计费。

**定位判断：** 不是 CMS 或应用平台竞品，是 **Capability Plane 里 Auth + Billing + Org/Team
的 SaaS-in-a-box 参考**，同类于本文已收录的 Appwrite（但 Appwrite 更底层通用，Foundel
更偏"AI 生成代码时开箱即用的托管后端"这个细分定位）。它把 Multi-tenant 的组织/团队/计费
模型做成了托管黑盒，这部分正好是 Optimus 目前用 `packages/optimus-api` 自建、且明确写在
本文第 5 节"必须由 Optimus 自己掌握的核心"里的内容（Permission、账本、审计），不适合
直接照搬其托管模式，但其"团队/角色/计费"的数据模型划分可以作为参考。

### 10.2 tiun — AI/SaaS 商用后端（Auth + Billing + Payments）

[tiun.io](https://docs.tiun.io/)，定位是"AI 和 SaaS 产品的商用后端"：把认证、计费、
用量制/时间制付费（pay-for-what-you-use，而非订阅制）、客户数据库和分析打包成一体化
后端，主打给内容/媒体类产品做非订阅付费墙（Payment Snippet 嵌入）。

**定位判断：** 同 Foundel，属于 **Capability Plane 的 Payment + Billing 参考**，且更聚焦
"用量计费/按次付费"这个模型，不覆盖 Gateway、Manifest、子应用治理等 Optimus 的核心分层。
两者都不构成需要单独分层分析的完整平台竞品，仅记录在案，供未来做 Payment Provider
选型或计费模型设计时对照。

### 10.3 Untitled UI React — Experience Plane 的 UI 组件参考

[untitledui.com/react](https://www.untitledui.com/react/docs/introduction)，是当前最大的
开源 React 组件库之一，基于 **React Aria v1.20 + Tailwind CSS v4.3 + TypeScript v5.9**，
配套同名 Figma UI Kit。关键特征：

- **Copy-paste 模式，不是 npm 依赖**：选中组件后源码直接拷进项目，不作为 `node_modules`
  依赖引入，没有版本锁定和黑盒样式覆盖的问题，代价是升级需要手动重新拷贝/diff；
- 组件行为层基于 React Aria（无样式、无障碍优先的行为库），样式层是 Tailwind，
  两者职责分离；
- 免费层开源，付费层（$349 起）解锁 5000+ 组件和 250+ 成品页面 + Figma 源文件。

**与本仓库现状的区别（当前是两套并行的前端技术栈）：**

| 维度 | `optimus-ui`（管理后台，现状） | `optimus-next`（C 端，现状） | Untitled UI React |
|---|---|---|---|
| React 版本 | React 18 | React 19 | 不限（面向 React 18/19 均可，需 React Aria 支持） |
| 组件基座 | Ant Design 5（+ Pro Components，UMD 包依赖） | 自建 `src/design-system/` + lucide-react | React Aria（行为）+ Tailwind（样式），copy-paste |
| 样式方案 | Tailwind 3 + SASS（与 antd 主题叠加） | Tailwind 4 + CVA | Tailwind 4.3 |
| 引入方式 | npm 依赖，主题靠 antd ConfigProvider/token 覆盖 | 自建组件，源码在仓库里 | 源码直接拷入仓库，非依赖 |
| 无障碍 | antd 自带，覆盖面广但定制受限 | 视自建组件实现程度而定 | React Aria 原生保证，行业公认基线较高 |

**能不能拿来用，结论：**

- **对 `optimus-next`（C 端）**：技术栈匹配度高——同为 Tailwind 4 + CVA 风格、无 UI 框架
  运行时依赖、组件源码进仓库这套模式和 `src/design-system/` 现在的自建路线本质相同。
  如果要扩充 C 端组件库，Untitled UI React 可以作为"抄作业"的参照实现或直接挑选组件
  拷贝改造，比从零画 Figma 稿再实现快，且不引入新的 npm 依赖和版本风险。
- **对 `optimus-ui`（管理后台）**：不适合替换。当前管理后台深度绑定 Ant Design 5 +
  Pro Components（ProTable、表单联动等复杂交互组件是自己写会很贵的部分），迁移成本
  高且收益不明确——Untitled UI React 没有对标 ProTable 这类企业级中后台组件的现成方案，
  换栈相当于把管理后台的表格/表单体系推倒重来。TASKS.md/ROADMAP.md 里明确写着 antd
  v4→v5 清理都被列为"可延后"技术债，说明当前 antd 栈本身还没到必须换的临界点。
  如需引入，只应作为管理后台里个别新增的、非 Pro-Components 强依赖页面的局部尝试，
  不作为整体替换方案。
- **共用前提不成立**：本仓库 `docs/history/TASKS_ARCHIVE_2026-08-to-09.md` 里已经记录过
  `optimus-ui`（React 18 + antd 5）和 `optimus-next`（React 19 + Tailwind 4）双栈导致
  共享 `design-system` 抽包被搁置的问题（等第二个真实消费方出现再做）。引入 Untitled UI
  React 不会消除这个双栈问题——它只能给 Tailwind 那一侧（`optimus-next`）用，不能同时
  服务 antd 那一侧，所以不构成"统一两个前端 UI 方案"的答案。

**官方资料：**

- [Untitled UI React — Introduction](https://www.untitledui.com/react/docs/introduction)
- [Untitled UI vs. shadcn/ui](https://www.untitledui.com/blog/untitled-ui-vs-shadcn)
- [Untitled UI vs. React Aria Components](https://www.untitledui.com/blog/untitled-ui-vs-react-aria)
- [Foundel](https://foundel.dev/en)
- [tiun. Docs](https://docs.tiun.io/)
