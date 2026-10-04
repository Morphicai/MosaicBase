# Spec Delta

## ADDED Requirements

### Requirement: Probe 与管理发现的独立状态

系统 SHALL 分别记录 Runtime Probe、Management Discovery、配置检查、真实试登录和 Realm 发布状态。任一状态不得替代另一状态；C 端公开配置 SHALL 只包含所有必要准入条件满足的 Connection。

#### Scenario: 只有 Probe 通过
- **WHEN** Provider Runtime Settings 显示 Google enabled，但没有配置完整管理范围或真实试登录证据
- **THEN** 后台显示探测结果，Connection 不得自动发布到 C 端

#### Scenario: Management Discovery 通过
- **WHEN** 管理 Adapter 读取到完整 Provider 方法目录
- **THEN** 新方法进入待导入目录，保留 upstreamState 和 Scope，不自动创建公开 Realm Binding

#### Scenario: 本地关闭覆盖上游开启
- **WHEN** 上游 Provider 报告方法 enabled，但管理员关闭本地 Connection
- **THEN** C 端不公开该方法，下一次同步不得自动重新开启本地开关

### Requirement: Provider 扩展能力的可解释状态

系统 SHALL 为管理后台提供 Provider 能力的安全状态和原因码，包括 unauthorized、scope_insufficient、unknown、stale、disabled、runtime_driver_unavailable、trial_required 和 ready。原因码不得包含 Secret、Token 或供应商原始响应。

#### Scenario: 权限不足
- **WHEN** Management Adapter 因 Scope 不足无法读取 Provider 配置
- **THEN** 后台显示 scope_insufficient 和重新授权/调整权限动作，不显示空方法表

#### Scenario: 真实试登录过期
- **WHEN** Connection 的运行配置指纹变化或试登录有效期到期
- **THEN** 该 Connection 回到 trial_required，不能仅凭旧快照发布
