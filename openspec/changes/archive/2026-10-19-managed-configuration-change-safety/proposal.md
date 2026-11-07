# 词条、站点与MF配置变更安全

## Why

词条译文、站点JSON和MF映射整份保存，事务没有校验操作者看到的旧状态。词条导入缺少绑定实际差异的预览，需要将编辑意图与提交状态明确关联。

## What Changes

- **BREAKING** 词条、站点和MF控制面接受各自预期修订，陈旧写入409，不覆盖当前值。
- 词条导入先预览实际键/语言差异，再按相同内容及命名空间修订原子确认；保持既有merge/replace语义。
- 提供显式词条刷新与缓存时限说明；站点禁用语言显示真实影响；公开SiteSDK结果保持既有业务形状。
- 不构建通用配置中心、实时推送、MF版本兼容引擎或AI翻译。

## Capabilities

### New Capabilities

无；扩展现有业务规范，避免建立重复能力。

### Modified Capabilities

- `i18n-management`：词条CAS及预览绑定的批量导入。
- `i18n-public-read`：实际显式刷新及缓存新鲜度语义。
- `site-configuration`：站点CAS和语言影响确认。
- `capability-module-management`：MF控制面CAS，保持简单登记/替换。

## Impact

词条/站点/Federation模型、BFF、shadcn表单、I18nSDK、安装种子和仓库脚本；不扩展数据库/云供应商支持声明。

调研依据、顺序与非目标见[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)。本变更仅完成方案准备；实现与验收任务保持未勾选。
