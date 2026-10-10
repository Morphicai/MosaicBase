# Design

## Context

以老后台实际行为、现有 API 与正式规范为依据，保留存量包名。

## Goals / Non-Goals

完成本变更业务闭环；AI 翻译、备份和整版发布继续延期。

## Decisions

1. 保留 Core 的数组/list 响应，BFF 显式转换；namespace 摘要包含全部已出现语言。
2. 导入导出统一为 {namespace,entries:{key:{translations,remark}}}。先验证全批，再事务写入；允许回导已清空命名空间。merge 只补缺失/空白，replace 替换文件中同名键，保留未列出的键。
3. Portal 使用 namespace=portal、key=blog.searchButton 等相对键。公开读取缺语言回退 zh-CN，应用提供同语言内置兜底。
4. I18nSDK 提供 namespace/locale 隔离的 TTL 缓存与清缓存；SSR 显式配置 baseURL。前台只替换少量文案。
5. 使用应用内 shadcn 默认组件，后台界面保留本地中英字典；AI 翻译等待 Agent 基础。

## Risks / Trade-offs

历史勾选和编译成功不能证明业务闭环；以真实回读和浏览器验收为准。临时数据只放独立验收库。
