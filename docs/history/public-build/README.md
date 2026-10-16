# Public Build过程与证据索引

这里保存不同日期、分支、界面和环境的过程记录。当前实现看[现状总览](../../public-build/CURRENT_STATE.md)，功能证据与未验证项看[后台清单](../../public-build/ADMIN_FUNCTION_VERIFICATION.md)，唯一总进度看[主需求§9](../../PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)。历史“已闭环”只覆盖记录的范围。

## 过程的主要阶段

| 阶段 | 记录与主要变化 | 使用边界 |
| --- | --- | --- |
| v1尝试与基线 | [v1交付文档](../public-build-v1-deliverables)、[v2基线快照](BASELINE_V2_2026-10-05.md)、[旧执行计划](EXECUTION_PLAN_BEFORE_REVIEW_2026-10-11.md) | v1视觉层被否决；v2基线包含当时旧界面。均不能描述后来main的当前能力 |
| 早期Portal样式 | [2025-12-21设计说明](PORTAL_DESIGN_SYSTEM_2025-12-21.md) | 冻结的旧配色/排版探索，不作为当前品牌或mosaic-admin组件约定 |
| 2026-10-06 C端接线 | [Portal接线](PORTAL_WIRING_ACCEPTANCE_2026-10-06.md) | 记录当时配置导航/首页/页脚；后续固定导航和站点瘦身替代这些契约，保留原始取舍与测试环境 |
| 2026-10-06 新后台基础 | [基础验收](../../../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md) | 当时内容只读；后续M1–M5替代“尚无编辑/上传”的阶段状态，登录/权限证据仍需按范围使用 |
| 2026-10-09 分类/编辑/媒体/发布 | [分类](../../../openspec/changes/archive/2026-10-09-public-build-m1-categories/verification.md)、[编辑器](../../../openspec/changes/archive/2026-10-09-public-build-m2-article-editor/verification.md)、[选择器](../../../openspec/changes/archive/2026-10-09-public-build-m3-media-picker/verification.md)、[发布预览](../../../openspec/changes/archive/2026-10-09-public-build-m4-publish-workflow/verification.md) | 新后台真实操作记录，不等于当前production候选整体验收 |
| 2026-10-09 Docker实现 | [镜像/重建记录](../../../openspec/changes/archive/2026-10-09-public-build-t02-docker-install/verification.md) | 资产已存在，但已初始化测试状态不能证明production首次Setup；原限制保留 |
| 2026-10-09 网站/用户 | [站点M5](../../../openspec/changes/archive/2026-10-09-public-build-m5-site-config/verification.md)、[用户T08](../../../openspec/changes/archive/2026-10-09-public-build-t08-users-auth/verification.md) | M5宽配置已被瘦身替代；T08用户写操作主要API/CLI，不能写成全套新后台浏览器通过 |
| 2026-10-10 媒体可用性/译文 | [媒体](../../../openspec/changes/archive/2026-10-10-public-build-m07-media-usability/verification.md)、[译文](../../../openspec/changes/archive/2026-10-10-public-build-t07-translation-closure/verification.md)、[搜索与文档补尾](T07_SEARCH_AND_DOCS_ACCEPTANCE.md) | 图片复制/插入/发布、译文索引有实际证据；后台编辑窄屏与完整键盘仍未统一验收 |
| 2026-10-10 配置收敛 | [站点瘦身](../../../openspec/changes/archive/2026-10-10-public-build-site-config-slim/verification.md) | home/footer/navigation从契约和存储移除；以当前契约/源码核对含糊过程描述 |
| 2026-10-10 四项基础主链 | [词条](../../../openspec/changes/archive/2026-10-10-public-build-i18n-admin-parity/verification.md)、[认证](../../../openspec/changes/archive/2026-10-10-public-build-auth-console-parity/verification.md)、[服务治理](../../../openspec/changes/archive/2026-10-10-public-build-service-ops-parity/verification.md)、[嵌入](../../../openspec/changes/archive/2026-10-10-public-build-admin-embed-parity/verification.md) | 真实Core/临时SQLite/示例服务与SDK主链；不包含所有供应商、具体业务和生产部署 |
| 2026-10-11 界面/默认数据/延期业务 | [后台中英与控件](../../../openspec/changes/archive/2026-10-11-admin-ui-language-component-parity/verification.md)、[英文默认](../../../openspec/changes/archive/2026-10-11-english-bootstrap-defaults/verification.md)、[业务撤下](../../../openspec/changes/archive/2026-10-11-defer-business-subapps/verification.md) | 内容语言不改；三项业务不开放；本机迁移范围与浏览器回归明确记录 |
| 停服交接与文档整理 | [进展快照](PROGRESS_CHECKPOINT_2026-10-11.md)、[本次整理依据](DOCUMENT_REVIEW_2026-10-11.md) | 服务关闭、数据保留；文档整理不计新的功能验收 |
| 2026-10-16 博客/文档交付后暂停 | [交接记录](PROGRESS_CHECKPOINT_2026-10-16.md)、[博客验收](../../../openspec/changes/archive/2026-10-16-public-build-mosaic-story/verification.md)、[文档验收](../../../openspec/changes/archive/2026-10-16-public-build-developer-docs/verification.md) | 本地CMS发布与开发/生产文档验收；T16/T17留待恢复开发，公网与同版发布仍须另验 |

## 怎样使用过程记录

先找具体功能和对应界面/环境，判断是已实现、真实操作、fixture还是未执行。不同日期的测试数量不相加成“全仓通过”；旧Quill/MinIO或旧UI结果不替代当前Tiptap/local的生产验收。临时截图路径可能已被清理，不以路径存在与否补造测试结果。

早期的T01–T07记录和[被停止的草案](../retired-changes)保留原未完成事实；已经交付的当前变更以OpenSpec归档和主规范为准。当前工作计划只在docs/public-build维护，不在这里继续追加待办勾选。
