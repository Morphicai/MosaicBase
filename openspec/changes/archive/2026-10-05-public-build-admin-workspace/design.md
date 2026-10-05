# Design

## Context

管理员登录由 Core /login 签发 JWT，/perm/user/codes 返回已有权限。UserController.one/info 是管理用户资源，编辑者无法仅凭内容权限读取自己。C 端认证由独立 Auth SDK 处理，不复用作后台登录。

## Goals / Non-Goals

交付可操作的后台入口与角色导航；内容编辑器、供应商面板与完整用户管理按后续任务交付，不创建无功能页面入口。

## Decisions

- 独立 Next App Router Admin 使用 @optimus/design-system 和 @optimus/permission。
- /console-api/session 管理浏览器会话，/console-api/public 提供明确的 Setup/验证码入口，/console-api/core 只代理同一 Gateway 的受保护调用。
- Cookie HttpOnly、SameSite=Lax；Secure 按部署的公开 HTTPS URL 设置。原 JWT 由 Core 验证，BFF 不获得平台根签名密钥。过期/失败时明确重新登录。
- 每次写操作验证 Origin 与已配置后台公开 origin，拒绝跨站请求；代理拒绝路径穿越，不转发浏览器自报 Authorization/内部特权头，不缓存受保护响应。
- 新增 /user/me 从服务端登录主体读取自己的 ID，与读取其他用户的管理资源区分。
- 本任务导航仅工作台、实际内容列表与自己的账号；后续任务加入具备完整实现的入口。
- 默认 CMS 切换新 Admin 容器；现有扩展业务暂时仍有旧 UI 的真实入口，不增设旧路由别名。

## Risks / Trade-offs

- BFF Cookie 仍承载平台 JWT → HttpOnly + HTTPS + Origin 校验，响应剥离 token；服务端每次鉴权。
- 接口故障不能被吞为匿名 → 区分网络故障、401、403，提供可重试错误状态。
- 角色变动与停用 → 从 Core 获取最新资料/权限，不以客户端缓存放行。
- 业务模块尚未迁移 → 未就绪模块不进入默认导航，当前内容页真实只读，编辑由 T05 交付。
