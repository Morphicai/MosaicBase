# Proposal

## Why

独立应用目前要在部署清单、服务登记样例和 MF 发布材料中重复填写信息，且每次发布 SDK 都要接上 Core 的提交接口。我们需要让开发者按公开协议交付，也能选择工具生成同样的制品；平台负责发现、审核和生效。

## What Changes

- 保留 `mosaic.app.yaml` 作为可选的部署清单。运行中的应用声明通过 `/.well-known/mosaic-manifest` 提供入口、业务权限和平台授权申请，按需引用独立、不可变的 MF 发布清单。
- 把应用声明与发布包发现接入 Core：平台可从已登记、尚未对外接入的服务读取声明；同一套协议支持 SDK 生成、手写 JSON 和自行部署。MF 拉取复用现有制品验证、审核、激活和回滚。
- Developer Kit 提供可安装的构建模块、声明与 SDK 编写接口、可选服务端发现处理器；框架通过示例接入。保留 Shell 的 `createSdk(ctx)`、异步初始化和清理能力。
- Admin 显示来源、待审核差异、失败原因、当前生效版本和公开地址。Portal 提供已获准公开的应用说明；消费者继续通过全局 MF 注册表运行，不增加应用映射。
- **BREAKING**：授权申请从部署清单迁到应用声明，业务 MF 的提交式发布迁到平台拉取；更新仓库内示例、开发模板和部署文档，不维护双写或旧数据迁移。官方 MF 导入和消费方式保持原样。

## Capabilities

### New Capabilities

- `public-application-discovery`：从固定站点路由读取经过批准的应用公开说明。

### Modified Capabilities

- `subapp-manifest`：运行时入口、权限、授权申请和 MF 引用的声明；部署与接入分离；支持已登记但尚未接入的内部发现。
- `capability-module-management`：业务 MF 由授权来源拉取，沿用不可变版本与平台控制的生效快照。
- `application-extension-reference`：交付可安装的开发工具，与手写协议使用同一套真实验收。

## Impact

- 涉及 Core 部署集成、服务目录和 MF 注册表、Admin、Portal、Developer Kit、Notes 与独立工作台。无需新增常驻服务、外部模块管控台或第二套加载器。
- 在途 `deployment-control-plane` 的 `app-deploy-manifest` 和 `deployment-orchestration` 尚未同步为主规格，实施时一并修订其授权来源、发现时机和审批边界，防止归档时恢复旧语义。
- 不包含 Hel 加载器兼容、灰度分发、生产进程内热切换、通知或统一 npm 发布。
