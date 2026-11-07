> **仓库说明**：本仓库是 Mosaic Base 的**归档库**，以 git submodule 形式挂载在主仓库
> `docs/history` 路径（[morphixai-cms](https://github.com/Morphicai/morphixai-cms)）。
> 下方索引中的相对链接在主仓挂载视角下有效；在本仓库单独浏览时仅作历史追溯。

---

# 历史文档索引

此处保存验收事实、研究/评审、旧进度和被替代计划。它们不能作为当前接口、配置步骤或完成状态的依据；当前入口见 [文档导航](../README.md)。

| 分类 | 内容 |
| --- | --- |
| [认证验收与评审](auth/records) | 按文件日期保留真实/fixture 边界、失败原因和数据影响 |
| [认证旧方案](auth/designs) | Broker 初期、旧管理/OAuth、交互协议和调研；当前以认证架构与三模式协议为准 |
| [已停止/替代计划](retired-changes) | 原 OpenSpec 任务记录；未勾项保持未完成，增强需求移到当前待办索引 |
| [项目进度快照](project) | 治理前 TASKS/ROADMAP 的完整原文，用于追溯，不用于今天排期 |
| [Public Build过程与证据](public-build/README.md) | 各版本、验收环境、取舍与替代关系，连接到当前功能验证清单 |
| [Public Build 2026-10-11 进展快照](public-build/PROGRESS_CHECKPOINT_2026-10-11.md) | 已保存提交、服务关闭、基础交付范围、延期业务和继续入口 |
| [外部参考调研](research) | 参考方案与当时判断，不表示项目已实现全部参考能力 |
| [旧数据库脚本](db-migrations-legacy/README.md) | 仅历史阅读；结构管理使用各服务 TypeORM 迁移 |
| [早期实施计划](legacy-specs/README.md) | 原.kiro/specs的缓存、数据库、初始化与生命周期计划；原文和未完成任务保持不变 |
| [基础设施早期研究](research/INFRASTRUCTURE_ABSTRACTION.md) | 选型、旧验收和阶段流水；当前支持矩阵见[基础设施指南](../INFRASTRUCTURE.md) |
| 早期安全设计 | [技术模型](auth/designs/SECURITY_MODEL_2026-09-05.md)、[面向客户说明](auth/designs/SECURITY_FOR_CUSTOMERS_2026-09-05.md)；只保留当时取舍，当前承诺见[安全边界](../SECURITY_MODEL.md) |
| [CLI初版验收](cli/ACCEPTANCE_2026-09-29.md) | 冻结的首次验收记录，当前命令见[CLI README](../../packages/optimus-cli/README.md) |
| [CLI设计方案原稿](cli/OPTIMUS_CLI_DESIGN.md) | 首版已实现后的设计理由留存；命名迁移按[技术命名边界](../NAMING.md)另行立项 |
| [多存储连接需求原稿](public-build/STORAGE_MANAGEMENT_REQUIREMENTS.md) | T18 已按 P1–P5 交付归档；当前使用以[存储指南](../STORAGE.md)为准 |
| [旧 Broker 原型](auth-provider-broker-services-v1/README.md) | 被评审替代的原型，不是完成归档 |

完成变更的 proposal/design/specs/tasks 在 [OpenSpec 归档](../../openspec/changes/archive)。2026-10-04 本轮核对并归档了 UUID、未消费来源删除、供应商探测消费、FormSchema、三种登录模式、Supabase 手机 OTP、Better Auth 管理与常用方式八个变更；Auth UI 已在此前完成归档。它们的正式约定已同步到主规范。

已替代的旧管理和 Portal/方法暴露计划保留原完成事实。Supabase OAuth 管理生命周期/上游写入、匿名 Runtime 等未完成内容没有被标成已完成；后续范围见 [TASKS](../../TASKS.md)。

历史文档中的源码路径、环境状态和测试数量属于记录时点。若路径已变化，使用该文件的 Git 历史或归档替代索引追溯。历史资料中重复的现行说明可以清理，独有的失败、取舍和验收证据保留。
