# Design

## Context

现有 Core 提供 setup/status、setup/initialize、captcha/img、login、user/me 与文章管理接口。login 返回 JWT，页面脚本、HTML、JSON 响应与本地存储不应暴露该载荷。user/me 当前委托 UserService.findOne，没有权限快照；认证守卫已计算当前主体的 perms，共享权限包已提供通配码匹配。旧后台继续运行在 8082。新后台包尚未创建，8090/8091 也尚未登记。

## Goals / Non-Goals

交付可运行的新工作台入口与实际只读内容列表。完整编辑器、媒体、站点写入、供应商管理与 Docker 拓扑分别由 T05–T08/T02 完成；不做假页面入口或旧框架整体迁移。

## Decisions

1. 新应用目录使用 mosaic-admin，私有包名使用 @mosaic-base/admin，新增配置采用 MOSAIC_*；共享依赖沿用当前工作区实际包名，旧包和代码层面品牌在本轮功能交付后统一迁移。Next/React 与现有 Portal 使用同一已锁定版本；shadcn 官方 new-york-v4 registry 的组件源放在本应用 components/ui，Radix 负责 Sheet 焦点和键盘交互。C 端视觉不合并。
2. Server Components 读取安装和身份状态。实例未初始化去 Setup，无 Cookie 或过期会话去登录，网络故障展示可重试页面；不通过故障状态判断安装/登录。
3. BFF 只转发本阶段使用的明确路径。写请求 Origin 必须等于配置的 MOSAIC_ADMIN_PUBLIC_URL；不信任浏览器提供的转发地址或 Authorization。JWT 仅放 host-only、HttpOnly、SameSite=Lax Cookie，HTTPS 下使用 Secure；不将登录 token 透传给页面。每次受保护读取由 Core 再验证。
4. user/me 从登录主体返回白名单安全字段与当前 perms，不受查询 ID 影响；复用当前认证守卫的主体权限，不新增平行权限体系。服务端与导航均用共享 matches，后端拒绝越权。
5. 新后台使用 8090/8091 槽位；平台预留区扩至 8099，L2 仍从 8100 开始。旧后台 8082 保留，生产入口与 Docker 不在本变更改切。
6. 本地中英文 JSON 支持基础入口；界面语言与文章内容语言分开。浅深主题使用标准语义变量。设计组件通过真实表单、列表和侧栏使用，而非仅生成空库。

## Risks / Trade-offs

本阶段内容列表只读，不能宣称完整 T05。Core 目前无管理员 token 撤销接口，退出清除本浏览器 HttpOnly Cookie；停用/过期由 Core 每次请求判定。多实例部署与 Gateway 管理入口切换在 Docker 阶段验证。外部组件源码保留 MIT 许可与来源。
