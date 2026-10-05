# Next 管理后台（v1 交付，已废弃）

> **状态：已被替代，仅作历史记录。** 本文描述 `packages/optimus-admin`——该包
> **不在当前基线**，其视觉与界面已被否决。后台方案需重新决定。
>
> 仍然有效的需求是 [PB-02、PB-08](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [T04 需求说明](../../public-build/tasks/04-admin-workspace.md)；
> 当前状态见 [现状总览](../../public-build/CURRENT_STATE.md)（含旧后台 `optimus-ui` 的现状）。
> 自 `docs/public-build/` 移入；旧路径不再保留：ADMIN_WORKSPACE.md`。

默认 CMS 后台为 `packages/optimus-admin`，使用 Next App Router 和 [共享设计包](DESIGN_SYSTEM.md)。管理员认证、账号状态与权限来自 Core；C 端 Auth SDK/UI 的身份与会话仍独立。

## 当前入口

- 未安装实例进入 Setup，创建管理员与站点后跳转登录。
- 登录使用真实账号密码及验证码；不提供公共默认密码。
- 工作台、自己的账号、内容编辑/预览/发布、分类和媒体库已可用；操作见[内容与媒体指南](CONTENT_AND_MEDIA.md)。[站点设置](SITE_AND_PORTAL.md)已可维护；供应商和用户完整管理在 T08 交付，未就绪入口不挂空页面。
- 编辑者仅需内容权限即可登录、读取自己的资料与查看内容；读取其他用户仍需 `platform:user:read`。

## 运行

```sh
pnpm --filter optimus-admin... run build
pnpm dev:admin
```

本地默认监听 8082，固定 Gateway 来源为 `OPTIMUS_GATEWAY_URL`，未配置本地回退到 8084。`ADMIN_PUBLIC_URL` 为浏览器访问的公开 origin，默认 CMS Compose 明确提供该值；HTTPS 部署的 Cookie 使用 Secure。

`pnpm dev:auth` 现已启动 Next Admin、API、Portal 和 Better Auth；当前开发配置需按已有 mx-env 接线准备。默认 Docker 使用 `docker-compose.cms.yml`（未纳入基线），新后台监听与原 UI 复用同一个部署槽位。原 CRA UI 仍是扩展业务编排的真实消费者，后续迁移结束再清理；本次没有新建旧路由兼容入口。

## 浏览器边界

| 入口 | 职责 |
| --- | --- |
| `/console-api/session` | 登录、当前会话和退出；token 只进入 HttpOnly Cookie |
| `/console-api/public/*` | 明确允许的 Setup/验证码路径 |
| `/console-api/core/*` | 固定 Gateway 的受保护 API，注入服务端 Cookie 的 Bearer |
| `/api/user/me`（Core） | 自己的资料，忽略他人 ID 参数 |

写操作验证请求 Origin，代理拒绝路径穿越，不接受浏览器自报的 Authorization/内部特权头；受保护请求不缓存。原 token由平台验证，BFF 不持有签名主密钥。认证结果按 Core 当前 `Bearer JWT` 契约在入口解析为 Cookie 内的 JWT，不增加两种格式兼容分支。

退出清除后台浏览器会话；直接 Core Bearer 的签发/使用仍遵守平台自身策略，不把清除 Cookie 宣称为所有已签发 token 全局撤销。

## 验收

管理员与仅内容权限编辑者需分别经过真实验证码登录。后续请求可用当前浏览器导出的私有 storageState 复验：

```sh
CMS_ADMIN_BROWSER_STATE=.dev/public-build/admin-state.json \
mx-env run --no-global -f .env.docker-e2e.local -- node scripts/public-build-admin-check.mjs
```

该脚本只操作自己的本地验收实例，验证 HttpOnly、无 localStorage token、自查不越界、越权/跨站拒绝、窄屏、退出和无效会话。storageState 包含会话，保留于忽略目录且使用 0600；不要提交或公开。首次安装另用干净实例执行 UI Setup，不能由既有安装状态推断通过。
