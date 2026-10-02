# Spec Delta

## ADDED Requirements

### Requirement: 上游设置更新后的目录和验证状态

上游设置保存 SHALL 根据服务端读回证据刷新方法目录，保留管理员的 Connection 本地开关与 Realm 发布选择。配置读取或写入成功 SHALL NOT 代替真实登录证据；影响登录执行或信任的上游 Google 设置变化 SHALL 使旧试登录证据失效。

#### Scenario: 开启上游 Google
- **WHEN** Google 开关写入并经读回确认开启
- **THEN** 目录更新上游状态，但未导入或未发布路径不自动发布，不新建业务用户和 Session

#### Scenario: 更换 Google 凭据
- **WHEN** 已验证路径对应的上游 Google Client ID 或 Secret 变化
- **THEN** 路径要求新配置的真实试登录，旧证据不能使新版本继续显示为已验证

#### Scenario: 关闭上游 Google
- **WHEN** 准确项目范围内的读回证据确认 Google 已关闭
- **THEN** 按既有运行准入阻止该路径新登录，保留身份记录和管理员的本地选择

#### Scenario: 管理读取失败
- **WHEN** 配置写入后无法确认最终上游状态
- **THEN** 显示待确认或未知并保留安全历史观测，不将失败读取当作已关闭或认证成功
