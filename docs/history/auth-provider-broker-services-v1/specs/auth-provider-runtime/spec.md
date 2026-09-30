# Spec Delta

## MODIFIED Requirements

### Requirement: Realm 登录方式公开描述
系统 SHALL 为 Realm 返回全部已发布且有效的路径，包含可区分名称、排序、kind、interaction 与安全能力。实例／Connection／Binding 停用、归档、未绑定、测试资源及 Policy 所需检查无效的方式 SHALL NOT 出现在清单。清单与认证执行 SHALL 使用一致的准入；凭据 SHALL NOT 公开。

#### Scenario: 消费端发现可用登录方式
- **WHEN** 已启用 Realm 同时发布多条 Google 和密码路径
- **THEN** 清单保留全部路径，客户端可以明确选择 connectionKey

#### Scenario: Connection 被归档
- **WHEN** 管理员归档一个已展示的 Connection 后请求清单
- **THEN** 该 Connection 不再出现，且旧 key 不能开始认证

#### Scenario: 指定路径不可用
- **WHEN** 显式选中的路径在提交前失效
- **THEN** 认证返回该路径不可用，不自动向另一供应商发送凭据

## ADDED Requirements

### Requirement: Connection capability registration dispatch
注册 SHALL 按选中的 Connection 能力执行；未开放注册或未部署的交互 SHALL 返回明确错误，不固定转交另一个内置供应商。

#### Scenario: Provider registration disabled
- **WHEN** 用户对不支持或已关闭注册的供应商路径提交注册
- **THEN** 请求被拒绝，其它 Connection 不收到注册数据
