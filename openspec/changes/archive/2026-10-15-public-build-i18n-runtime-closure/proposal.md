# Proposal

## Why

人工词条、事务导入及I18nSDK已有实现与验收，但缺少当前独立CSR消费案例、SSR/CSR缓存失效和故障回退的共同证据，管理弹窗提交期间仍可修改输入或关闭导入。正式规范仍把已延期的AI补全写成必需能力。

## What Changes

- 补齐人工管理的超时、忙碌互斥、输入保留和导入文件错误恢复，使用既有官方控件和中英文文案。
- 文档页增加真实CSR案例，与SSR案例同时展示；可选中英、重新加载并显式清缓存，失败时展示本地回退和重试。
- 验证真实SDK语言隔离、TTL和清理，在途清理不能将旧响应重新写入缓存；后台编辑、SSR原始HTML与CSR网络消费分别回读。
- 明确源文zh-CN回退与站点默认语言独立；移除正式规范中的AI必做要求，Agent工具写入仍保持人工/未来Agent复用契约。

## Capabilities

### Modified Capabilities

- `i18n-management`: 人工管理失败恢复和AI延期边界。
- `i18n-public-read`: 独立SSR/CSR案例与缓存/回退验证。

## Impact

后台词条页、client-sdk测试、Portal文档案例/SSR读取器、独立临时SQLite验收与当前文档。无新增数据库模型，不接AI服务；C端全部页面SDK应用化后续推进。
