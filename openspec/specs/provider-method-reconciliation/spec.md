# provider-method-reconciliation Specification

## Purpose
规范供应商方法发现、检查与发布之间的关系，向管理员提供可解释且有范围的上游状态，并使管理健康故障不会默认阻断独立有效的认证执行，同时保持本地发布权和身份安全边界。

## Requirements

### Requirement: 有范围的方法目录

系统 SHALL 通过可选 Management Adapter 返回方法键、上游状态、观察时间/配置版本和完整性范围，包括未知或未实现方式。发现缺权限/失败/不完整 SHALL NOT 当作空清单删除；新增 SHALL NOT 自动发布。Auth0 SHALL 按选定 Application 判断分配，Supabase flags SHALL NOT 冒充完整登录验收。

#### Scenario: 部分发现
- **WHEN** 重新发现只返回部分方式或超时
- **THEN** 保留先前目录/身份，显示 unknown/stale 和范围，不把缺项当关闭

#### Scenario: 新方式或未支持方式
- **WHEN** 上游增加 Microsoft 但平台未部署相应能力
- **THEN** 仅展示目录及不支持原因，不向 C 端发布

#### Scenario: 完整关闭证据
- **WHEN** 有准确实例/应用/方法范围的完整证据表明上游已关闭
- **THEN** 阻止该路径新登录，不删除身份或改写管理员本地选择

### Requirement: 管理健康与登录可用性分离

public-config 和 begin/complete SHALL 共用本地开关、Runtime 能力/配置/信任及明确禁用证据的准入。首次发布 SHALL 只要求 Runtime/配置准入通过；Runtime 指纹改变 SHALL 使旧试登录记录失效并显示为可选待验收状态。管理超时/检查超期 SHALL 默认只显示 unknown/stale，不单独阻断已发布、运行配置有效的认证；严格新鲜检查只能管理员显式选择。

#### Scenario: 管理 API 不可达
- **WHEN** 已发布路径运行配置有效而管理 API 连续超时
- **THEN** 合法 Runtime 仍可登录，后台明确显示未知和观察时间

#### Scenario: 配置改变
- **WHEN** 影响执行或信任的配置指纹改变
- **THEN** 旧成功检查失效，拒绝未重新验证的新版本发布

#### Scenario: 严格检查策略
- **WHEN** 管理员明确要求检查新鲜而快照过期
- **THEN** 按所选策略阻止新登录，并显示确切原因

#### Scenario: 多路径精确选择
- **WHEN** SDK 指定一条不可用 Google 或密码路径
- **THEN** 返回该路径失败，不转送其它供应商；省略 key 仅在同种交互选择首个有效路径
