# Proposal

## Why

首版需求已经分成独立任务，但后台、部署及语言基线尚未落定。先以现有实现的可核实证据决定主线，避免全页面迁移或可选服务扩大一个月范围。

## What Changes

- 交付首版技术基线、页面清单、P0 任务覆盖和阶段依赖。
- 核对权限、文章编辑器和供应商配置面板，运行已有行为测试作为迁移输入。
- 固定 Next 后台、默认部署组合、语言/刷新语义和 alpha 版本目标；选择依据与限制明确记录。
- 用户已授权自主实施 T01–T12；商业计划书 T13 不进入本次开发。

## Capabilities

### New Capabilities

无。本任务是技术决策与发布规划，设置 skip_specs，不虚构已实现的运行能力。

### Modified Capabilities

无。各功能行为变更在对应交付任务建立 delta。

## Impact

docs/public-build 技术决策、发布总需求及验收历史；独立开发分支 release/public-build-v0.1。实际功能、生产数据库和远端部署不在本任务修改。
