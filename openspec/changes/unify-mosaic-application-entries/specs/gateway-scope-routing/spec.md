## ADDED Requirements

### Requirement: 入口保留规则跨渠道一致

平台 SHALL 在相同 Host、平面和入口类型下，让声明审批、手工注册、管理试配及运行时执行一致的保留规则。API scope 限定为未占用的小写业务 slug，保持 /api、/admin、/internal 的平面、服务身份和授权边界。

#### Scenario: 禁止登记平台已使用的 scope

- **WHEN** 业务通过任一入口申请 site-oidc、metrics-lite、login、register、captcha、update、m 或 oss
- **THEN** 明确拒绝并报告保留原因。升级前列出已有冲突，禁止无提示改写现有配置

#### Scenario: 资源与协议分开试配

- **WHEN** 管理员试配主域 /_next 或 favicon.ico，以及映射域已授权的显式静态资源
- **THEN** 主域保留渲染器资源，映射域按本域规则分发，试配与实际归属一致。平台协议、回调和私有入口不可被通配页面抢占
