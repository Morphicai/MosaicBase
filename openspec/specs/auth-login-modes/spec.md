# auth-login-modes Specification

## Purpose
让平台使用 form、redirect、custom-ui 三种方式接入已发布登录路径，允许供应商独立实现不同认证交互，统一通过可信服务端交接建立平台账号和业务会话，并保持 SDK 与 React/浏览器解耦。

## Requirements

### Requirement: 三种接入方式
登录方式及开始响应 SHALL 使用 mode=form/redirect/custom-ui。OTP、Magic Link、二维码 SHALL NOT 成为额外顶层方式；旧 interaction/credential-request/challenge 别名 SHALL 移除。

#### Scenario: 表单与跳转保持可用
- **WHEN** 已发布内置密码、Supabase 密码或标准 OIDC 方式被选择
- **THEN** 消费端获得 form 或 redirect 描述，继续建立平台 Session

### Requirement: 自定义组件自行管理交互
custom-ui SHALL 指定部署时注册的 componentKey。组件 SHALL 能执行不透明动作并自主管理任意步骤，SHALL NOT 被要求提供 FormSchema 或使用统一流程 Hook。未注册组件 SHALL 明确不可用，不执行远程代码。

#### Scenario: 两个不同的组件流程
- **WHEN** 已注册组件自行执行确认、补充输入等不同交互
- **THEN** 平台 SDK 只负责事务动作与可信完成交接，不预设步骤顺序

#### Scenario: 未安装组件
- **WHEN** 方法指定未注册或远程 URL 的组件
- **THEN** UI 显示不可用／协议拒绝，不切换到另一 Connection

### Requirement: 前端保持会话来源可信
组件完成通知 SHALL 携带可核验的完成凭据。业务成功事件 SHALL 在平台 Session 查询成功后发出；组件 JSON 用户信息或布尔成功 SHALL NOT 建立 Session。

#### Scenario: 假完成通知
- **WHEN** 组件仅提供 success/userId/email 或伪造、过期、跨事务票据
- **THEN** 不签发 Session，不发 SIGNED_IN

### Requirement: SSR 与多平台
SDK SHALL 不导入 React/DOM/供应商 SDK；自定义 UI SHALL 仅在消费端加载。SSR SHALL 能渲染方法描述和安全占位，SHALL NOT 自动发起供应商认证或暴露私有事务凭据。

#### Scenario: SSR 首屏
- **WHEN** 服务端渲染带有 custom-ui 的方法列表
- **THEN** 返回安全占位与公开描述，客户端加载已注册组件后继续交互

### Requirement: 应用内浏览器回跳保持同源
C端应用 SHALL 将浏览器本地保存的回跳意图限定为应用内路径，拒绝绝对外部URL、协议相对地址、反斜杠和控制字符。语言入口代理 SHALL 保留实际请求origin，避免主机别名转换导致Cookie离开原作用域。

#### Scenario: 歧义外部回跳
- **WHEN** 浏览器本地回跳意图为 `/\outside.test`
- **THEN** 登录完成后留在当前应用的安全首页，不导航外部主机

#### Scenario: 本地请求主机
- **WHEN** 在127.0.0.1完成登录并返回语言首页
- **THEN** 重定向仍保留该请求origin，不自动改为localhost或其它站点
