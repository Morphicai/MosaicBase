# Proposal

## Why

首版需要现代后台入口，同时保留平台自己的身份与授权。现有前端把管理员 token 放在 localStorage，且自己的用户资料接口要求管理其他用户的权限，不适合仅有内容权限的编辑者。

## What Changes

- 新增独立 Next Admin，使用共享设计组件提供 Setup、登录、工作台、只读内容入口、自己的账号与退出。
- 增加同源会话及固定 Gateway 代理，管理员 token 使用 HttpOnly Cookie，不返回浏览器 JSON 或 localStorage。
- 增加当前管理员自己的资料接口，不接受他人 ID，服务端权限和账号状态仍由 Core 校验。
- 默认 CMS 编排切换 Next Admin；未实施的业务功能不伪装为可用导航。

## Capabilities

### New Capabilities

- `admin-browser-session`: 管理浏览器的会话、同源调用、自己的资料、权限导航和安装入口。

### Modified Capabilities

无。admin-menu、permission-core 和 unified-auth-chain 原有规则继续适用。

## Impact

packages/optimus-admin、新的 user/me、部署/开发启动入口和文档。旧 Admin 在扩展业务部署迁移期间保留真实消费者，默认 CMS 不依赖其旧路由或 token 存储。
