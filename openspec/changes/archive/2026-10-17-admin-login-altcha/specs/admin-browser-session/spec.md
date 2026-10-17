## MODIFIED Requirements

### Requirement: 管理浏览器会话隔离

管理员登录 SHALL 使用平台认证结果建立 HttpOnly 浏览器会话；响应和客户端持久化存储不得包含管理员 token。写操作 SHALL 拒绝非允许来源。正常登录 SHALL 不要求识图；达到服务端失败阈值后 SHALL 展示中英文的勾选或自动计算验证，失败允许重新验证，切换账号不得复用旧证明。

#### Scenario: 登录成功
- **WHEN** 管理员通过真实账号密码及服务端要求的计算验证登录
- **THEN** 浏览器获得 HttpOnly 会话 Cookie，能读取工作台，不在 JSON/localStorage 中获取 token

#### Scenario: 挑战交互
- **WHEN** 登录达到保护阈值
- **THEN** 页面保留账号，展示无需识图的可访问验证控件，窄屏和主题下正常显示，计算失败或过期可重试

#### Scenario: 退出或过期
- **WHEN** 使用者退出或 Cookie 失效
- **THEN** 后台受保护页面要求重新登录，代理请求返回 401，不产生循环跳转

#### Scenario: 跨站写入
- **WHEN** 写请求 Origin 与后台公开地址不符
- **THEN** 请求被拒绝，不转发修改操作
