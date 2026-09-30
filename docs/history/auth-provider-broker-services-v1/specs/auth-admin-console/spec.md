# Spec Delta

## MODIFIED Requirements

### Requirement: Auth 控制面拓扑可见
后台 SHALL 按 Integration 展示方法目录及 Realm 发布，分别呈现上游状态、本地开关、配置／真实登录检查、时间、有效期与原因。未支持方式 SHALL 显示但不可发布；后台 SHALL 不返回或显示密钥、Cookie、密码或 token。

#### Scenario: 查看 Auth0/Supabase 连接
- **WHEN** 管理员进入控制台
- **THEN** 可以看到实例下的具体路径及每条路径的检查、开关和项目发布

#### Scenario: 多个 Google
- **WHEN** Auth0、Better Auth、Supabase 等实例各提供 Google
- **THEN** 管理员能独立管理各路径，关闭一条不关闭其它路径

#### Scenario: 上游检查失败
- **WHEN** 同步失败或缺权限
- **THEN** 后台显示未知及原因和观测时间，不显示为已验证或擅自删除配置
