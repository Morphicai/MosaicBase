# T16：无头基座、简单MF管理与C端应用

范围与验收以本文为准，整体状态仅在[总表](../../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)维护。详见[设计](../../../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)、[架构](../../../openspec/changes/archive/2026-10-17-headless-capability-foundation/architecture.md)、[实施计划](../../../openspec/changes/archive/2026-10-17-headless-capability-foundation/implementation-plan.md)、[C端拆分](../../../openspec/changes/archive/2026-10-17-headless-capability-foundation/client-decomposition.md)及[实施任务](../../../openspec/changes/archive/2026-10-17-headless-capability-foundation/tasks.md)。方案不代表功能已实现。

## 目标与范围

Mosaic Shell是独立C端基座和MF提供者/组装者，平台运行时SDK统一MF交付。首版只完成登记、选择、加载和使用；开发者保证接口、依赖、版本和发布健壮性。Portal只负责Web接入，Core Gateway复用现有服务路由；应用维护自己的页面/SSR、授权和数据。

| 板块 | 首版要求 |
| --- | --- |
| Shell | 独立工程/构建与最小宿主，提供MF runtime及稳定SDK名称入口，UI/认证可选 |
| 基础能力 | 默认http/storage/上下文MF可替换，显式初始化、实例复用和释放；请求/用户范围隔离 |
| 领域SDK | Auth/词条/内容/媒体等MF factory，消费基础上下文，业务自己保证接口兼容 |
| 简单管理 | key/名称/entry/expose/运行端/启停，以及应用能力映射的读取/保存/增加/替换 |
| 生效方式 | 保存后刷新或Node重启，消费端报告真实加载错误；不把保存当运行成功 |
| 站点与业务 | 参考站点保留博客/文档/SSR/SEO/媒体/语言/身份，Zone完成用户自有数据流程 |

保留管理权限、服务端秘密隔离、加载失败反馈及既有Auth/服务/业务授权。MF配置停用与业务服务停用分别处理，不能宣称撤回已有JS或自动撤销会话。

实施按真实词条消费→后台登记/替换→认证→现有站点迁移→Notes Zone→部署交付逐阶段闭环。各阶段交付物、前置依赖与A01–A12验收矩阵只在上述实施计划维护，勾选只在OpenSpec任务维护。

## 验收

1. Shell真实通过browser/Node MF运行，不靠旧工程改名或只有不可运行的库交付。
2. 后台登记和替换应用映射后，重启消费者通过原能力名称实际使用默认/自定义SDK；无需重建Shell，无版本/契约兼容、依赖图或完整性校验流程。
3. MF不可达/错误导出如实失败，适用时可重试；无静默本地后备、自动回退或伪成功。
4. 无Auth公开组合、storage合法零值/TTL/范围、SSR不访问browser存储、并发用户与私有配置隔离有效。
5. Node Auth Provider真实接入现有注册/准入及登录/刷新/退出，过期/重放/非法证明/停用规则保留。
6. 站点原始HTML/SEO、文档/媒体/语言保持；SSR传递本次安全browser配置，分端兼容由开发者保证。
7. Zone深链/刷新/登录回跳/续期/退出、双用户数据范围、重启持久化及服务停用拒绝通过。后台发布加前台只读不能代替用户写入。
8. 临时生产环境验收，不修改体验数据；仓库外应用/制品/容器消费由T17另验。

## 明确后续

版本仓库/比较、契约/共享依赖兼容、依赖图/求解/自动初始化、产物摘要/完整性、发布快照/审批、模板版本合并、实例反馈/对账、灰度/自动回退/热替换均后续独立完善，不作为本轮前置或预建整套表/接口。

同页业务微前端、完整Auth替换/迁移、Auth Core独立、AI翻译和完整备份继续各自范围。默认保持无Redis和简洁部署，目标静态/SSR组合按实际Docker验收确定。
