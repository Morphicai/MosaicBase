# Tasks

## 1. 实例与管理发现

- [x] 1.1 接通 Integration 关系、共享配置、独立开关和检查快照；同 TypeORM 迁移在 SQLite 副本/MySQL 空库及重复运行验证。
- [x] 1.2 Management Adapter 统一目录/检查/导入；Auth0 application assignment、Supabase flags/管理权限和缺权限/部分目录的 HTTP fixture 通过。
- [x] 1.3 手动/定时 reconciliation 记录范围/时间/原因；测试新增不发布、完整禁用、unknown 保留事实和本地子开关不覆写。

## 2. 运行发布与会话

- [x] 2.1 public-config/begin/complete 共用准入，默认管理 stale 不停有效 Runtime；测试首次/指纹改变的试登录证据、明确关闭及显式 strict freshness。
- [x] 2.2 pause/revoke 与实际持久租约一致；会话测试验证保留旧会话、立即撤销及 refresh 不丢失 lease。

## 3. 消费端和验收

- [x] 3.1 后台四状态/原因与独立管理、SDK/UI 多路径精确选择及 SSR/订阅同步；行为检查与相关构建通过。
- [x] 3.2 CLI 在 dev API 组合配置/发现/导入/发布/登录/撤销，记录实际数据影响；spec/diff 校验和当前架构更新，不固化 CI。
