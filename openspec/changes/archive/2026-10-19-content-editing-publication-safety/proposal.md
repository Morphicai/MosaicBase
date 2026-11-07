# 文章编辑与发布安全

## Why

保存、预览和发布当前通过文章ID串联，无法识别旧页面或绑定操作者刚保存的版本；草稿版本还有原地修改入口。需要先固定内容快照与并发边界，才能安全增加后续编辑能力。

## What Changes

- **BREAKING** 管理写入要求预期编辑修订，发布/预览绑定明确版本；同步全部仓库调用方，不保留缺少前置条件的旧入口。
- 文章版本内容采用追加快照，历史修改/恢复转为创建新快照；保留公开版本隔离、媒体引用保护和权限。
- 冲突与响应丢失可识别，后台保留输入并提供比较/重新加载；本轮不增加协同编辑、自动保存、历史管理大界面或定时发布。

## Capabilities

### New Capabilities

无；扩展现有业务规范，避免建立重复能力。

### Modified Capabilities

- `content-publication`：不可变编辑快照、预期修订与指定版本发布/预览。

## Impact

Core文章/版本/预览、Admin/BFF、SDK内部类型、旧后台及脚本调用方；SQLite/MySQL前向迁移与独立生产验收。

调研依据、顺序与非目标见[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)。实施与验收状态以本变更tasks和verification为准。
