# 当前文档入口

本目录中的指南描述当前约定与接入方式。正式行为规范在 [openspec/specs](../openspec/specs)，接口细节以包导出类型与服务端实现核对；发现不一致时修正或记录差异。历史记录不作为当前实现指令。

## 品牌

- [Mosaic Base 品牌](BRAND.md)：当前 B2 主 Logo、A3/B3/C1 备用资产、字标、浏览器图标、部署者品牌及技术命名迁移边界。

## 发布需求

- [首个 Public Build 需求与整体任务进度](PUBLIC_BUILD_REQUIREMENTS.md)：用户八项要求、必要补充、验收主场景，以及 12 个首版任务和 1 个发布后商业计划/产品演示任务的状态、依赖和说明入口。当前是规划，不代表已经交付。
- [Public Build 基线](public-build/BASELINE.md)：当前有效基线的提交、内容边界、本机启动方式、测试现状与回退路径；后续闭环以此为准。
- [执行计划](public-build/EXECUTION_PLAN.md)：从现在到公开发布要做什么、按什么顺序、哪些需要人决定。
- [现状总览](public-build/CURRENT_STATE.md)：当前基线有什么、缺什么、哪些说法经不起核对；开始新任务前先读这份。
- [Mosaic Base Admin](../packages/mosaic-admin/README.md)：新后台安装、登录、权限工作台、只读内容列表和 8090 开发入口。
- [新后台基础验收](../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md)：全新 SQLite 的实际浏览器流程、权限与故障验证、截图及未覆盖范围。
- [v1 交付文档（已废弃）](history/public-build-v1-deliverables/)：上一版本的技术基线、Docker 自部署、品牌规范、后台、内容媒体、站点 Portal 六份说明。其视觉与界面已被否决，**不要据此实现**；仍有效的是需求与验收标准，见主需求文档。
- [平台能力需求](PLATFORM_CAPABILITY_REQUIREMENTS.md)：长期平台目标，与首版发布范围分开维护。

## 认证

| 要解决的问题 | 当前文档 |
| --- | --- |
| 整体边界、模型、供应商和交付范围 | [认证架构](AUTH_ARCHITECTURE.md) |
| RCAM 抽象、身份归属与业务授权的关系 | [RCAM 模型](AUTH_RCAM_MODEL.md) |
| 数据表、唯一键、证明和冲突 | [账号标识模型](AUTH_ACCOUNT_IDENTIFIER_MODEL.md) |
| 两次不同供应商登录、验证状态变化 | [多次登录流程](AUTH_TWO_PROVIDER_LOGIN_FLOWS.md) |
| 自建、共享或隔离账号目录 | [Realm / Domain 示例](AUTH_REALM_DOMAIN_EXAMPLES.md) |
| 认证来源接入、方式管理和项目发布 | [后台配置](AUTH_ADMIN_CONFIGURATION_DESIGN.md)、[目录与暴露](AUTH_ADAPTER_METHOD_EXPOSURE.md) |
| 实现供应商插件与管理组件 | [适配器协议](AUTH_PROVIDER_EXTENSION_PROTOCOL.md)、[管理组件](AUTH_PROVIDER_ADMIN_COMPONENTS.md) |
| form / redirect / custom-ui、事务和完成交接 | [三种登录模式](AUTH_LOGIN_MODES_DESIGN.md)、[FormSchema](AUTH_FORM_SCHEMA_REQUIREMENTS.md) |
| Logo、顶部 Tab、底部图标和自定义展示 | [Auth UI](AUTH_UI_PRESENTATION.md) |
| 配置自部署默认供应商 | [Better Auth 管理](AUTH_BETTER_AUTH_MANAGEMENT.md) |
| 使用供应商短信验证码 | [Supabase 手机 OTP](AUTH_SUPABASE_PHONE_OTP.md)、[手机号风险边界](AUTH_PHONE_OTP_RISK.md) |
| 自动化与真实供应商验收边界 | [验收指南](AUTH_ACCEPTANCE.md) |

包级用法：[Auth SDK](../packages/auth-sdk/README.md)、[Auth UI](../packages/auth-ui/README.md)、[Better Auth 服务](../packages/auth-provider-better-auth-service/README.md)、[Portal 接入](../packages/optimus-next/docs/AUTH_USAGE.md)。

## 多语言词条

- [词条 API 与 SDK 接入](../packages/client-sdk/README.md#managed-translation-entries)：人工管理、公开读取、缓存、回退和导入格式。
- [C 端演示文档](../packages/optimus-next/src/app/docs/sdk/i18n/page.tsx)：`/docs/sdk/i18n` 使用与博客相同的 SDK 读取器。

## 平台与业务

- [平台架构](../ARCHITECTURE.md)、[路线图](../ROADMAP.md)、[能力需求](PLATFORM_CAPABILITY_REQUIREMENTS.md)。
- [基础设施现状与目标](INFRASTRUCTURE_ABSTRACTION.md)、[环境](ENVIRONMENT.md)、[端口](PORT_ALLOCATION.md)。
- [管理子应用接入](../packages/admin-embed/README.md)：动态菜单、服务限定身份、第三方隔离及 SDK 协议。
- [Gateway 路由](GATEWAY_SCOPE_ROUTING.md)、[第三方服务接入](THIRD_PARTY_ONBOARDING.md)。
- [安全模型](SECURITY_MODEL.md)、[面向使用者的安全说明](SECURITY_FOR_CUSTOMERS.md)。
- [权限使用说明](PERMISSION_GUIDE.html)、[权限技术设计](PERMISSION_MODEL.html)。
- [商品到购买](ORDER_PURCHASE_LOOP.md)、[Optimus CLI](OPTIMUS_CLI_DESIGN.md)。

可视化资料：[平台结构图](ARCHITECTURE.html)、[Birdview 索引](../.birdview/README.md)。图与活动记录有自己的版本及基准，不能把历史图的检查结果当作今天代码的验收。

- [后台界面与组件审计](public-build/ADMIN_UI_COMPONENT_AUDIT.md)：中英文覆盖、标准控件、表格留白与检查命令。

## 状态与维护

[TASKS.md](../TASKS.md) 索引当前待办；具体执行清单在对应进行中变更。已完成变更在 [OpenSpec 归档](../openspec/changes/archive)，验收与旧方案在 [历史区](history/README.md)。维护规则见 [DOCUMENTATION.md](DOCUMENTATION.md)。
