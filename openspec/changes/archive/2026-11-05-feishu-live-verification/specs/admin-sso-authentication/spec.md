# Spec Delta

## MODIFIED Requirements

### Requirement: feishu-web 身份源驱动
系统 SHALL 提供飞书网页登录的内置 Driver(授权码 + 用户信息获取的非 OIDC 形态),配置字段、密钥只写不读与启停语义遵循既有 Driver 契约。驱动 SHALL 校验授权响应的防重放参数,身份源错误 SHALL NOT 被当作"身份不存在"返回给登录者,也不在响应中回显上游敏感细节。当应用已开通飞书邮箱读取权限且 userinfo 返回邮箱时,驱动 SHALL 产出已验证邮箱证明(proof source `feishu-tenant-email`),供身份域可信来源白名单采信;未开通权限或未返回邮箱时 SHALL NOT 产出该证明,也 SHALL NOT 因此报错。

#### Scenario: 正常飞书登录
- **WHEN** 管理员在飞书授权页同意并回调平台
- **THEN** 平台获取并验证飞书身份,进入链接判定与会话建立流程

#### Scenario: 上游故障
- **WHEN** 飞书接口不可用或返回错误
- **THEN** 登录者看到可重试的通用失败反馈,管理端审计记录真实原因

#### Scenario: 已授权邮箱时产出证明
- **WHEN** 飞书应用开通了邮箱读取权限且 userinfo 返回 email
- **THEN** 验证身份携带 proof source 为 `feishu-tenant-email` 的已验证邮箱证明,邀请制认领等下游消费方可在身份域白名单采信后使用

#### Scenario: 未授权邮箱权限
- **WHEN** 飞书应用未开通邮箱读取权限
- **THEN** 登录照常完成,不产出邮箱证明,不报错;依赖邮箱证明的下游流程(如邀请钉死)按证明缺失处理
