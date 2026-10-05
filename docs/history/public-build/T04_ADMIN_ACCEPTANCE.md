# T04 Next Admin 验收

日期：2026-10-05。基准：`5d9d76a`，分支 `release/public-build-v0.1`。当前说明见 [后台指南](../public-build-v1-deliverables/ADMIN_WORKSPACE.md)。

## 实际闭环

- 独立 Next Admin 类型检查/生产构建与干净容器构建通过，默认 CMS 已切换新后台。扩展业务的原 UI 仍有真实消费者，未添加旧路由别名。
- 全新 `morphix-t04-setup` 项目/卷通过新 UI 完成 Setup，HTTP 201，跳转到登录。原 dev 数据未修改。
- 管理员与只持有 `platform:content:read/write` 的专用编辑者，分别通过真实验证码与随机测试密码登录并进入工作台。
- 实测登录 HTTP 200，响应不含 accessToken，Cookie HttpOnly，localStorage 无 token。当前本地 HTTP 的 Secure=false；公网 HTTPS 的 Secure 分支未在本轮宣称已验。
- 编辑者可读取自己的资料/内容列表，`user/me?id=another-user` 仍是自己；用户列表返回 403。
- 非允许 Origin 的内容写入和退出请求返回 403；退出后 session 401，无效 Cookie 返回登录，没有循环跳转。
- 360/768/1440 宽度无页面溢出，实际桌面/移动截图已查看。内容列表使用真实 API，当前只读；编辑由 T05 完成。

## 问题与修复

1. 自查原先走管理他人资源接口，需要 user:read；新增自身资源 user/me，只采用服务端 req.user.id。
2. Core 的 accessToken 是 Bearer JWT。最初代理重复添加前缀导致登录后 session 401；按当前契约提取 JWT 后再次真实登录通过。没有支持旧 Cookie 形状的分支。
3. 干净构建 next-themes 类型解析到 React 18；增加类型 peer 的 packageExtensions 并更新锁文件，React 19 设计包与后台重新构建通过。

## 证据与限制

真实登录、空库 Setup 与实际浏览器会话已验证。角色创建/授权曾用自有短期 JWT fixture 调真实 Core API；这只用于测试资料准备。最初权限传输诊断也有明确 fixture 标识，之后由真实验证码登录会话重复验证，不能把 fixture 当登录证据。

复验脚本 `scripts/public-build-admin-check.mjs` 用现有私有浏览器状态检查边界。会话/密码/验证码截图和 trace 留在忽略目录，不进入公共记录。OpenSpec 严格校验、文档、差异、端口及 4 项运行配置检查通过。

未完成范围继续由各任务维护：内容编辑/媒体安全 T05，网站配置 T06，多语言 T07，完整用户/供应商管理 T08。CLI/旧扩展业务仍使用当前 Core Bearer，后台 Cookie 退出不代表所有外部 Bearer 已全局撤销。尚未公网发布。
