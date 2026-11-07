# Mosaic Base 文档

本目录中的指南描述当前约定与接入方式。正式行为规范在 [openspec/specs](../openspec/specs)，接口细节以包导出类型与服务端实现核对；发现不一致时修正或记录差异。历史记录不作为当前实现指令。

> 语言说明：开发者主入口（[README](../README.md)）与[术语表](GLOSSARY.md)英文优先；深层参考文档与本页导航当前为简体中文。新读者建议阅读顺序：[术语表](GLOSSARY.md) → [平台架构](../ARCHITECTURE.md) → [自部署](SELF_HOSTING.md) → [deploy 工具](../deploy/README.md)。

## 从这里开始（按任务）

### 运行与部署

| 你想做什么 | 从这里开始 |
| --- | --- |
| 从零安装并创建管理员 | [自部署](SELF_HOSTING.md) → Setup → 发布内容与媒体 |
| 选择本地或云端文件存储 | [RustFS、R2、Supabase、AWS S3、TOS与媒体访问](STORAGE.md) |
| 默认无Redis或启用Redis | [普通缓存、数据库认证状态与可选Redis](CACHE.md) |
| 了解部署和安全限制 | [基础设施支持矩阵](INFRASTRUCTURE.md) → [安全边界](SECURITY_MODEL.md) |
| 外包仓库交付与排错 | [部署控制面外包交付说明](DEPLOY_DELIVERY.md) |
| 在Zeabur部署（已停服——冻结存档，不代表可复现路径） | [服务划分、Dockerfile、变量、数据卷与域名](ZEABUR.md) |

### 理解项目

| 你想做什么 | 从这里开始 |
| --- | --- |
| 快速理解术语与概念 | [术语表](GLOSSARY.md) → [平台架构](../ARCHITECTURE.md) |
| 了解项目定位、能做什么、与同类项目的区别 | [README](../README.md)（英文）→ [平台能力需求](PLATFORM_CAPABILITY_REQUIREMENTS.md) |
| 了解整体进度与剩余范围 | [主需求状态表](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度) |

### 内容与运营

| 你想做什么 | 从这里开始 |
| --- | --- |
| 安全编辑和发布文章 | [修订、快照、冲突与授权预览](CONTENT.md) |
| 上传和使用媒体 | [媒体使用](MEDIA.md) |
| 维护品牌、SEO 与语言 | [通用站点配置](SITE_CONFIGURATION.md) |
| 多语言词条管理 | [人工管理与 SSR/CSR 接入](TRANSLATIONS.md) |

### 身份、安全与账号

| 你想做什么 | 从这里开始 |
| --- | --- |
| 管理员登录、会话与恢复（含免识图验证） | [登录保护指南](ADMIN_LOGIN.md) |
| 认证体系、身份源与 SSO | [认证分区](#认证) |
| 面向部署者与使用者的安全说明 | [安全说明](SECURITY_FOR_CUSTOMERS.md) → [安全边界](SECURITY_MODEL.md) |

### 开发与扩展

| 你想做什么 | 从这里开始 |
| --- | --- |
| 在本地修改项目 | [开发入口](../README.zh-CN.md#开发入口) → [环境配置](ENVIRONMENT.md) → [贡献规则](../CONTRIBUTING.md) |
| 使用内容、词条与身份能力 | [SDK选择与真实安装来源](SDK.md) → 对应包README及可编译示例 |
| 开发独立应用 | [应用边界](APPLICATIONS.md) → [仓库外开发kit](DEVELOPER_KIT.md) → [Notes参考](../examples/mosaic-notes/README.md) → [应用开发Skill](../.agents/skills/mosaic-app-development/SKILL.md) |
| 声明应用的部署参数 | [mosaic.app.yaml 部署声明规范](DEPLOY_MANIFEST.md) |
| 接入 Gateway 或三方服务 | [Gateway 路由](GATEWAY_SCOPE_ROUTING.md)、[第三方服务接入](THIRD_PARTY_ONBOARDING.md) |

### 治理与发布

| 你想做什么 | 从这里开始 |
| --- | --- |
| 准备公开源码或发布版本 | [开源与发布检查](RELEASING.md)、[许可声明](../THIRD_PARTY_NOTICES.md)、[安全报告](../SECURITY.md) |
| 命名与品牌 | [包名与技术标识](NAMING.md)、[Mosaic Base 品牌](BRAND.md) |
| 文档维护规则 | [文档治理](DOCUMENTATION.md) |

当前没有已发布的公共SDK包、镜像标签或托管演示。默认安装从源码构建；现有功能、T17与公开交付的剩余范围以[主需求状态表](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)为准。旧后台的组件说明只适用保留的optimus-ui，不能作为mosaic-admin开发规范。

以下分区是带说明的**参考清单**；上面的任务表是快速入口，同一文档允许被两处收录。

## 品牌

- [包名与技术标识](NAMING.md)：@mosaic-base实际包名、Optimus遗留位置、目标名与迁移验收。

- [Mosaic Base 品牌](BRAND.md)：当前 A 版三块俯视 Logo、字标、浏览器图标、部署者品牌及技术命名迁移边界。

## 发布需求

- [首个 Public Build 需求与整体任务进度](PUBLIC_BUILD_REQUIREMENTS.md)：首版范围、验收主场景与唯一总进度表，区分实现、模块验收和候选发布。
- [迭代方向（2026-10-21）](public-build/ITERATION_DIRECTION_20261021.md)：Zeabur停服后的自托管多供应商部署决策、部署后置顺序、OOS管理端SSO优先与当前优先级清单；已决策方向。
- [迭代方向（2026-10-20，已归档）](history/research/ITERATION_DIRECTION_20261020.md)：会议输入与调研稿，OpenZeabur 描述已被 2026-10-21 稿作废；仅作历史追溯。
- [后台实现与验证清单](public-build/ADMIN_FUNCTION_VERIFICATION.md)：真实工作区实现了什么，哪些是浏览器/API/fixture证据，哪些未验证或未实现。
- [业务改进方案与调研（已归档）](history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)：内容安全、配置/导入、T17外部交付、管理会话及应用运维的五份实施Spec及顺序；A–E 已闭环，保留调研与取舍记录。
- [执行计划](public-build/EXECUTION_PLAN.md)：从现在到公开发布要做什么、按什么顺序、哪些需要人决定。
- [现状总览](public-build/CURRENT_STATE.md)：当前main能力和边界，不以旧基线快照描述后续交付。
- [Mosaic Base Admin](../packages/mosaic-admin/README.md)：新后台真实页面、运行与接入说明，8090入口。
- [自部署指南](SELF_HOSTING.md)：当前Compose/镜像、首次安装、持久化和支持组合；公网与同版候选仍需相应验收。
- [Public Build过程与证据索引](history/public-build/README.md)：v1/v2、后续交付与取舍、验收环境和过期状态；不作为当前启动指令。
- [v1 交付文档（已废弃）](history/public-build-v1-deliverables/)：上一版本的技术基线、Docker 自部署、品牌规范、后台、内容媒体、站点 Portal 六份说明。其视觉与界面已被否决，**不要据此实现**；仍有效的是需求与验收标准，见主需求文档。
- [平台能力需求](PLATFORM_CAPABILITY_REQUIREMENTS.md)：长期平台目标，与首版发布范围分开维护。

- [应用接入](APPLICATIONS.md)：Portal SDK参考、自有持久化应用与仓库应用开发Skill。
- [无头SDK组合规范](../openspec/specs/shell-sdk-composition/spec.md)、[应用接入](APPLICATIONS.md)与[生产部署](SELF_HOSTING.md)：独立Shell、参考站点、Notes及双端MF；[设计记录](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)和[验收](../openspec/changes/archive/2026-10-17-headless-capability-foundation/verification-p6.md)说明范围，仓库外与公开交付仍单独验证。
- [SDK接入入口](SDK.md)：当前包的职责、真实安装来源、浏览器/服务端边界及可运行的文档示例检查。

## 认证

| 要解决的问题 | 当前文档 |
| --- | --- |
| 整体边界、模型、供应商和交付范围 | [认证架构](AUTH_ARCHITECTURE.md) |
| RCAM 抽象、身份归属与业务授权的关系 | [RCAM 模型](AUTH_RCAM_MODEL.md) |
| 数据表、唯一键、证明和冲突 | [账号标识模型](AUTH_ACCOUNT_IDENTIFIER_MODEL.md) |
| 两次不同供应商登录、验证状态变化 | [多次登录流程](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md) |
| 自建、共享或隔离账号目录 | [Realm / Domain 示例](AUTH_REALM_DOMAIN_EXAMPLES.md) |
| 认证来源接入、方式管理和项目发布 | [后台配置](history/auth/designs/AUTH_ADMIN_CONFIGURATION_DESIGN.md)、[目录与暴露](AUTH_ADAPTER_METHOD_EXPOSURE.md) |
| 管理员经飞书等身份源登录后台 | [管理端 SSO](AUTH_ADMIN_SSO.md) |
| 企业员工经自有 IdP 登录租户站点 | [租户 SSO 域名路由](AUTH_TENANT_SSO.md) |
| 实现供应商插件与管理组件 | [适配器协议](AUTH_PROVIDER_EXTENSION_PROTOCOL.md)、[管理组件](AUTH_PROVIDER_ADMIN_COMPONENTS.md) |
| form / redirect / custom-ui、事务和完成交接 | [三种登录模式](AUTH_LOGIN_MODES_DESIGN.md)、[FormSchema](history/auth/designs/AUTH_FORM_SCHEMA_REQUIREMENTS.md) |
| Logo、顶部 Tab、底部图标和自定义展示 | [Auth UI](AUTH_UI_PRESENTATION.md) |
| 配置自部署默认供应商 | [Better Auth 管理](AUTH_BETTER_AUTH_MANAGEMENT.md) |
| 使用供应商短信验证码 | [Supabase 手机 OTP](AUTH_SUPABASE_PHONE_OTP.md)、[手机号风险边界](AUTH_PHONE_OTP_RISK.md) |
| 自动化与真实供应商验收边界 | [验收指南](AUTH_ACCEPTANCE.md) |

包级用法：[Auth SDK](../packages/auth-sdk/README.md)、[Auth UI](../packages/auth-ui/README.md)、[Better Auth 服务](../packages/auth-provider-better-auth-service/README.md)、[Portal 接入](../packages/mosaic-site/docs/AUTH_USAGE.md)。

## 多语言词条

- [人工管理与 SSR/CSR 接入](TRANSLATIONS.md)：支持语言、源文回退、导入导出、缓存与两个独立演示。
- [词条 API 与 SDK 接入](../packages/client-sdk/README.md#managed-translation-entries)：人工管理、公开读取、缓存、回退和导入格式。
- [C 端演示文档](../packages/mosaic-site/src/app/docs/sdk/i18n/page.tsx)：`/docs/sdk/i18n` 使用与博客相同的 SDK 读取器。

## 内容与媒体

- [媒体使用](MEDIA.md)：默认本地存储、公开/私有访问、预览与复制、引用删除及文章 SDK 消费。
- [多存储连接与动态配置需求](history/public-build/STORAGE_MANAGEMENT_REQUIREMENTS.md)：连接管理、上传路由、历史文件归属与验收范围；[方案与实施计划](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/design.md)及[实际验收](../openspec/changes/archive/2026-10-19-storage-multi-connection-management/verification.md)已归档；当前使用见[存储指南](STORAGE.md)。
- [通用站点配置](SITE_CONFIGURATION.md)：品牌、SEO、语言、权限、文案回退与公开 API/SDK。

## 平台与业务

- [平台架构](../ARCHITECTURE.md)、[路线图](../ROADMAP.md)、[能力需求](PLATFORM_CAPABILITY_REQUIREMENTS.md)。
- [当前基础设施与支持矩阵](INFRASTRUCTURE.md)、[环境](ENVIRONMENT.md)、[端口](PORT_ALLOCATION.md)。长期目标与早期研究分别见平台需求及历史区。
- [管理子应用接入](../packages/admin-embed/README.md)：动态菜单、服务限定身份、第三方隔离及 SDK 协议。
- [Gateway 路由](GATEWAY_SCOPE_ROUTING.md)、[第三方服务接入](THIRD_PARTY_ONBOARDING.md)。
- [安全模型](SECURITY_MODEL.md)、[面向使用者的安全说明](SECURITY_FOR_CUSTOMERS.md)。
- [权限使用说明](PERMISSION_GUIDE.html)、[权限技术设计](PERMISSION_MODEL.html)。
- [商品到购买](history/ORDER_PURCHASE_LOOP.md)、[Optimus CLI](history/cli/OPTIMUS_CLI_DESIGN.md)。

可视化资料：[平台结构图](ARCHITECTURE.html)。图有自己的版本及基准，不能把历史图的检查结果当作今天代码的验收。Birdview 过程评审产物已归档至 [history/birdview](history/birdview/README.md)，不作为当前能力证明。

- [后台界面与组件审计](public-build/ADMIN_UI_COMPONENT_AUDIT.md)：中英文覆盖、标准控件、表格留白与检查命令。
- [开源与版本发布](RELEASING.md)：公开源码、候选构建、公网演示与发布资产分别验收。

## 状态与维护

[TASKS.md](../TASKS.md) 索引当前待办；具体执行清单在对应进行中变更。已完成变更在 [OpenSpec 归档](../openspec/changes/archive)，验收与旧方案在 [历史区](history/README.md)。维护规则见 [DOCUMENTATION.md](DOCUMENTATION.md)。
