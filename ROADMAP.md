# Mosaic Base 路线图

## 目标与分工

平台以管理后台和 C 端入口承载可扩展的业务域，统一认证、权限、服务目录、Gateway 与共享基础能力。当前结构见 [ARCHITECTURE](ARCHITECTURE.md)，行为约定在 [主规范](openspec/specs)，执行范围见 [TASKS](TASKS.md)。本文件不维护逐次提交、测试计数或临时分支状态。

## 当前基线

- L0：mosaic-admin管理后台、独立Shell/MF宿主、参考站点及仅服务端Portal、通用站点配置和已发布内容；后台采用应用内官方shadcn与本地中英文，embed/Zone接入机制已有实现。
- L1：平台 API、管理员认证、C 端 Broker/RCAM/Session、权限、服务目录与 Gateway；Auth SDK/UI已独立包化，领域运行SDK由所选MF交付。
- L2：partner、marketing、order源码保留但业务延期，暂不开放、不默认登记、不在后台展示；后续逐个验收再接入。
- Better Auth 是独立供应商服务，平台身份模型仍归 Core；Core 独立部署尚未实施。
- 数据结构由各服务 TypeORM 迁移维护。当前 SQLite/MySQL 主线，PostgreSQL 运行时还有缺口。
- 保留的订单代码有商品→订单→Mock支付→演示履约链路，不作为当前开放能力；真实支付与云供应商能力按各自验收，不把Mock/fixture扩展成生产结论。

已完成变更归档在 [OpenSpec history](openspec/changes/archive)；过程快照在 [文档历史](docs/history/README.md)。

## 阶段与完成判据

| 阶段 | 内容 | 完成判据 |
| --- | --- | --- |
| 平台契约 | 权限、目录、Gateway、账号/会话与 SDK 边界 | 合法访问和拒绝路径可验证，调用方与文档一致 |
| 独立业务服务 | partner/marketing/order 与管理 embed | 独立启动、注册、鉴权、业务闭环和部署路径成立 |
| 认证供应商 | 插件连接→能力→项目发布→认证→会话 | Runtime 真实可执行；云授权/投递单独留证；不强制管理 OAuth |
| 真实渠道 | 支付、邮件/SMS、外部社交及 AI 等 | 必要凭据和服务具备，真实/沙箱业务请求形成证据 |
| 部署与扩展 | Auth Core 独立、共享状态、模块前端 | 专门变更验证隔离/故障/权限边界，不提前宣称目标已实施 |

当前Public Build的后续开发与公开交付顺序见[执行计划](docs/public-build/EXECUTION_PLAN.md#7-恢复开发入口)。项目状态见[现状总览](docs/public-build/CURRENT_STATE.md)，逐功能证据见[后台清单](docs/public-build/ADMIN_FUNCTION_VERIFICATION.md)，唯一发布进度见[主需求§9](docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。已有模块不重复开发，当前源码可公开性与版本发布按[发布指南](docs/RELEASING.md)分别核对。

## 持续约束

1. 平台拥有业务账号/会话和授权；供应商提供证明，业务服务不能获得平台根签名秘密。
2. 服务接入通过明确 scope、manifest、Gateway target 和允许的 grants；资源权限仍由服务端校验。
3. 一方数据库配置复用共享机制，三方服务遵循独立数据库/密钥边界；不得混同。
4. 本项目尚未上线，接口/测试数据不为旧形状增加兼容分支；变动同步调用方，结构管理走迁移。
5. 发布、探测、真实认证和验收分开；部分目录/未执行场景如实标记，不用数字或绿色状态掩盖缺口。
6. CI、测试、Agent/CLI 是不同工具；CLI 提供稳定调用，不定义固定业务验收引擎。

## 延期范围

三项业务、AI翻译和完整备份恢复明确延期；原生SMS、匿名/扫码扩展、可选供应商OAuth管理、Auth Core独立部署、PostgreSQL运行时、真实渠道与module微前端均需明确实施条件。备份延期与原发布门槛需显式对齐，不将未验恢复写成已完成。详细待办见[TASKS](TASKS.md)。

参考目标：[平台能力需求](docs/PLATFORM_CAPABILITY_REQUIREMENTS.md)、[基础设施目标](docs/INFRASTRUCTURE.md)、[当前文档入口](docs/README.md)。研究与早期方案保留在历史区，不作为默认实施要求。
