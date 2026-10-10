# Proposal

## Why

新后台词条管理的数据结构与 Core 不一致，覆盖导入没有持久化，Portal 绕过 SDK。恢复人工管理并验证后台到前台闭环。

## What Changes

- 保留 Core 的数组/list 响应，BFF 显式转换；namespace 摘要包含全部已出现语言。
- 导入导出统一为 {namespace,entries:{key:{translations,remark}}}。先验证全批，再事务写入；允许回导已清空命名空间。merge 只补缺失/空白，replace 替换文件中同名键，保留未列出的键。

## Capabilities

### Modified Capabilities

- `i18n-management`: 上述业务闭环。
- `i18n-public-read`: SDK 缓存、回退与 C 端示例。

## Impact

Core i18n、mosaic-admin、client-sdk、Portal 和接入文档。
