# 早期实施计划

这里保留原 `.kiro/specs` 的缓存、数据库适配、初始化数据与子应用生命周期计划及编辑器元数据。归档时保留原文和原任务勾选；未勾项不自动变成已完成，也不把整份计划当作当前开工指令。

| 原计划 | 历史入口 | 当前说明 |
| --- | --- | --- |
| 缓存抽象 | [requirements](cache-provider-abstraction/requirements.md)、[design](cache-provider-abstraction/design.md)、[tasks](cache-provider-abstraction/tasks.md) | [当前基础设施](../../INFRASTRUCTURE.md) |
| 数据库适配 | [requirements](database-resilience-abstraction/requirements.md)、[design](database-resilience-abstraction/design.md)、[tasks](database-resilience-abstraction/tasks.md) | 当前默认SQLite；PostgreSQL配置/旧迁移记录不代表应用运行已获支持 |
| 初始化数据 | [requirements](onboarding-seed-abstraction/requirements.md)、[design](onboarding-seed-abstraction/design.md)、[tasks](onboarding-seed-abstraction/tasks.md) | [当前Setup与持久化](../../SELF_HOSTING.md) |
| 子应用生命周期 | [requirements](subapp-lifecycle-protocol/requirements.md)、[design](subapp-lifecycle-protocol/design.md)、[tasks](subapp-lifecycle-protocol/tasks.md) | [当前应用接入](../../APPLICATIONS.md)、T16/T17需求与独立OpenSpec |

当前需求状态见[Public Build](../../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)，继续开发使用[待办索引](../../../TASKS.md)和[恢复入口](../../public-build/EXECUTION_PLAN.md#7-恢复开发入口)。旧文本中的文件路径按其Git版本追溯，不创建旧路径占位副本。
