# admin-browser-session Specification

## Purpose
为自部署管理员与内容编辑者提供可运行的后台安装、登录和权限工作区，使浏览器会话不暴露管理员凭据，自己的资料与管理他人资源保持不同的授权边界。

## Requirements

### Requirement: 管理浏览器会话隔离

管理员登录 SHALL 使用平台认证结果建立 HttpOnly 浏览器会话；响应和客户端持久化存储不得包含管理员 token。写操作 SHALL 拒绝非允许来源。

#### Scenario: 登录成功
- **WHEN** 管理员通过真实账号密码与验证码登录
- **THEN** 浏览器获得 HttpOnly 会话 Cookie，能读取工作台，不在 JSON/localStorage 中获取 token

#### Scenario: 退出或过期
- **WHEN** 使用者退出或 Cookie 失效
- **THEN** 后台受保护页面要求重新登录，代理请求返回 401，不产生循环跳转

#### Scenario: 跨站写入
- **WHEN** 写请求 Origin 与后台公开地址不符
- **THEN** 请求被拒绝，不转发修改操作

### Requirement: 资料与权限来自平台

后台 SHALL 按已有具体权限码渲染导航，并由平台服务端最终拒绝越权调用。当前管理员资料 SHALL 只包含登录主体自己的安全身份字段与当前权限快照，不返回密码、盐值或 token。默认导航 SHALL 只开放已实现且主体有权限的入口。

#### Scenario: 内容编辑者
- **WHEN** 使用者只有内容权限
- **THEN** 可以读取自己的资料与内容入口，不能通过前端导航访问用户/角色/认证配置管理，直调未授权 API 仍被 Core 拒绝

#### Scenario: 指定他人 ID
- **WHEN** 当前资料请求额外指定另一用户 ID
- **THEN** 仍只返回登录主体自己的资料与权限，不返回他人数据

#### Scenario: 未实现工作区
- **WHEN** 某项管理页面尚未交付
- **THEN** 默认导航不提供无法完成操作的占位入口

### Requirement: 初始化与错误入口明确

后台 SHALL 将未安装实例引导到 Setup，将已安装实例引导到登录/工作区；故障与无权限状态不得伪装为不存在或永久加载。保存失败 SHALL 保留非敏感输入并提供可重试反馈。

#### Scenario: 首次访问
- **WHEN** 实例尚未安装
- **THEN** 显示可提交的 Setup，完成后进入登录；已安装实例拒绝再次初始化

#### Scenario: 网络故障
- **WHEN** 平台服务不可达
- **THEN** 页面展示可重试状态，不持续重定向

#### Scenario: 提交失败
- **WHEN** Setup 或登录请求失败
- **THEN** 显示错误，保留账号和站点等非敏感输入，允许重试
