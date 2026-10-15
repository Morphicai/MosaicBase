# Spec Delta

## ADDED Requirements

### Requirement: HTTP网关隔离平台会话Cookie
HTTP网关 SHALL 不向子服务转发基座管理员、嵌入身份、客户端刷新或待关联凭据Cookie。admin/internal Plane SHALL 不转发浏览器Cookie；page/publicApi SHALL 仅保留其可用的访问与应用Cookie。上游响应 SHALL 不覆盖平台管理员、客户端访问/刷新、待关联或嵌入凭据Cookie；admin/internal响应 SHALL 不写入浏览器Cookie。

#### Scenario: 上游凭据边界
- **WHEN** 请求包含平台私有Cookie并经网关进入服务
- **THEN** HTTP上游收不到该私有凭据，显式授权头和适用的应用访问Cookie仍按原协议处理

#### Scenario: 上游覆盖会话
- **WHEN** 子服务响应尝试设置平台会话Cookie
- **THEN** 该Cookie被剥离，page/publicApi的非平台应用Cookie可保留
