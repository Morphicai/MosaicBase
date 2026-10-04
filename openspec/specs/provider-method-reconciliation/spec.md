# provider-method-reconciliation Specification

## Purpose
规范供应商方法发现、检查与发布之间的关系，向管理员提供可解释且有范围的上游状态，并使管理健康故障不会默认阻断独立有效的认证执行，同时保持本地发布权和身份安全边界。

## Requirements

### Requirement: 有范围的方法目录

系统 SHALL 通过供应商插件的低权限探测和明确配置返回方法键、上游状态、配置检查、观察时间/配置版本和完整性范围，包括未知或未实现方式。本阶段 SHALL 不要求 Management Adapter；失败/不完整 SHALL NOT 当作空清单删除；新增 SHALL NOT 自动发布。Supabase flags SHALL NOT 冒充完整登录验收。Auth0 OIDC Discovery SHALL 仅确认协议能力，不能由此宣称具体 Connection 对当前 Application 已开放；默认提供托管路径，已明确声明的方法 SHALL 标明配置来源，试登录作为独立且可选的开发验收。

#### Scenario: 部分发现
- **WHEN** 重新探测只返回部分方式或超时
- **THEN** 保留先前目录/身份，显示 unknown/stale 和范围，不把缺项当关闭

#### Scenario: 新方式或未支持方式
- **WHEN** 上游增加 Microsoft 但平台未部署相应能力
- **THEN** 仅展示目录及不支持原因，不向 C 端发布

#### Scenario: 完整关闭证据
- **WHEN** 有准确实例/应用/方法范围的完整证据表明上游已关闭
- **THEN** 阻止该路径新登录，不删除身份或改写管理员本地选择

#### Scenario: Auth0 只有协议探测
- **WHEN** 插件成功读取 OIDC 元数据但无法列出应用内部方式
- **THEN** 返回托管登录路径与部分/未知目录，不自动显示已就绪 Google，不枚举 Connection 或抓取登录页推断

#### Scenario: 上游方法声明未获本次认证证明
- **WHEN** 管理员声明了 Google 方法但托管认证只证明供应商账号
- **THEN** 不因配置标签、请求 hint 或历史身份列表建立 Google 规范身份；只能按实际可核验证据发布对应方法

### Requirement: 管理健康与登录可用性分离

public-config 和 begin/complete SHALL 共用本地开关、插件 Runtime 能力/配置/信任及明确禁用证据的准入。首次发布 SHALL 只要求执行/配置准入通过；执行/信任指纹改变 SHALL 使旧试登录记录失效并显示为可选待验收状态。探测结果、检查时间和展示名称 SHALL NOT 单独等同或无故失效真实登录证据。低权限检查超时/超期 SHALL 默认显示 unknown/stale，不单独阻断已发布、运行配置有效的认证；严格新鲜检查只能管理员显式选择，并通过 `bindingConfig.requireFreshInspection` 以当前配置的成功检查及通用观察时间判断，不要求管理凭据，不保留旧管理检查字段 alias。

#### Scenario: 管理 API 不可达
- **WHEN** 已发布路径运行配置有效而管理 API 不可达
- **THEN** 首期 Runtime 与探测不调用管理 API，合法 Runtime 仍可登录

#### Scenario: 配置改变
- **WHEN** 影响执行或信任的配置指纹改变
- **THEN** 旧成功检查失效，拒绝未重新验证的新版本发布

#### Scenario: 严格检查策略
- **WHEN** 管理员明确要求检查新鲜而快照过期
- **THEN** 按所选策略阻止新登录，并显示确切原因

#### Scenario: 多路径精确选择
- **WHEN** SDK 指定一条不可用 Google 或密码路径
- **THEN** 返回该路径失败，不转送其它供应商；省略 key 仅在同种交互选择首个有效路径

#### Scenario: 检查通过但没有真实登录
- **WHEN** 当前供应商可探测且上游 Google 开关已开启，但没有对应成功试登录
- **THEN** 平台显示待验证，不能自动发布或建立业务用户/Session

#### Scenario: 单纯刷新检查
- **WHEN** 同一执行配置再次探测通过，只改变检查时间
- **THEN** 指纹保持稳定，已有真实登录证据继续有效

#### Scenario: 公开检查无法观察上游秘密
- **WHEN** 供应商内部 Secret 变化无法通过公开接口确认
- **THEN** 平台不宣称已获该变化或完整有效性，真实认证仍重新核验供应商结果
