# Proposal

## Why

Mosaic Base已确定产品名，但自有包仍混用@optimus、optimus-next、optimus-ui和nest-service，导致公开接入文档与实际安装/构建标识不一致。先统一真实包名与仓库调用链，再明确其余品牌和持久化标识的迁移边界。

## What Changes

- **BREAKING** 自有具名子包统一为`@mosaic-base/*`，根项目名使用mosaic-base；Core、Portal和旧后台分别命名core、portal、legacy-admin。
- 同步源码导入、动态解析、依赖清单、锁文件、构建/测试/CI和应用生成器，不保留旧scope委托包或别名。
- 当前指南、示例和正式规范中的真实包引用同步更新；冻结历史和已完成验收保留原名。
- 增加可重复的包命名检查，验证构建/解析与适用包测试。
- 盘点Optimus在显示品牌、CLI、SDK导出、环境变量、HTTP协议、目录及持久化身份中的剩余位置，给出迁移方案。本次不重命名目录、CLI bin、运行配置key、数据库或密码学域分隔符。

## Capabilities

### New Capabilities

- `package-namespace`：自有包命名与仓库内消费者一致性，区分包名和运行时身份标识。

### Modified Capabilities

- `admin-embed-protocol`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `auth-introspection`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `client-sdk`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `i18n-public-read`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `permission-codes`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `permission-core`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。
- `platform-client-sdk`：保持既有场景与行为，仅将规范中的包标识同步为真实新scope。

## Impact

根与workspace/nested admin-app清单、pnpm/npm锁文件、packages/examples源码、Docker/CI/验证工具、应用Skill和当前文档。现有SQLite、媒体、会话、服务目录与受保护本地配置保持原有数据和标识；公共npm发布及其scope账号授权另验。
