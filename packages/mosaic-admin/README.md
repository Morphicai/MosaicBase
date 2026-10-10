# Mosaic Base Admin

新后台包为 `@mosaic-base/admin`，目录为 `mosaic-admin`。现有共享包按其实际 `@optimus/*` 名称引用；旧包与协议在后续命名变更中统一迁移。

## 运行

```sh
pnpm --filter @optimus/brand build
pnpm --filter @optimus/permission build
pnpm --filter @mosaic-base/admin build
pnpm dev:admin
```

开发入口为 `http://localhost:8090`，8091 是本应用保留槽位。端口规则见[端口规范](../../docs/PORT_ALLOCATION.md)。

将 [.env.example](.env.example) 的非敏感配置写入本地配置：

| 配置 | 用途 |
| --- | --- |
| `MOSAIC_API_URL` | 服务端访问 Core 的 API 基准地址，开发默认 `http://localhost:8084/api` |
| `MOSAIC_ADMIN_PUBLIC_URL` | 浏览器使用的规范 origin，开发默认 `http://localhost:8090`；生产环境必须明确配置 |

浏览器访问的 origin 应与 `MOSAIC_ADMIN_PUBLIC_URL` 一致。HTTPS 入口下会话 Cookie 使用 Secure。旧后台继续使用 8082；本变更没有切换生产 Caddy 或 Docker 入口。

## 当前页面

| 路径 | 行为 |
| --- | --- |
| `/setup` | 未安装实例创建站点与首个管理员；已安装实例拒绝再次初始化 |
| `/login` | 验证码与密码登录，失败保留非敏感输入 |
| `/` | 当前账号与实际可访问的工作区入口 |
| `/articles` | 真实只读文章列表、搜索、状态与内容语言过滤、分页 |

UI 语言通过本地中英文 JSON 切换，独立于文章内容语言。主题使用中性色语义变量与浅深模式，Logo 复用 [B2 品牌资产](../../docs/BRAND.md)。

组件来自[官方 shadcn new-york-v4 registry](src/components/ui/SOURCE.md)，许可在 [LICENSE.md](src/components/ui/LICENSE.md)。组件放在 `src/components/ui`，应用表单、侧栏和列表共同使用；新增页面复用这些组件和 `globals.css` 的语义变量。

## 会话与权限

浏览器通过本应用的同源 BFF 登录。JWT 只存入 host-only、HttpOnly、SameSite=Lax Cookie，不返回到页面 JSON 或本地存储。当前身份与权限从 Core 的 `user/me` 白名单响应取得，每次受保护请求仍由 Core 验证。停用、删除与过期主体拒绝访问；退出清除本浏览器 Cookie，Core 尚无管理员 JWT 撤销接口。

BFF 只开放 setup/status、setup、captcha、session、me、articles 和 preferences。写请求验证 Origin；请求体不能选择转发地址或 Authorization。未实现的管理页面不进入默认导航。UI 不代替 Core 的最终权限检查。

## 验证

```sh
pnpm --filter @mosaic-base/admin typecheck
pnpm --filter @mosaic-base/admin test
pnpm --filter @mosaic-base/admin build
pnpm --filter @mosaic-base/admin test:e2e
pnpm check:ports
pnpm check:docs
```

HTTP 测试使用独立上游 fixture；浏览器测试启动完整 Core、全新临时 SQLite 和生产构建的新后台，在 8091 验证安装登录、权限边界和 360/768/1440 布局。验证码使用测试图片并走正常校验；外部 L2 安装不在此 fixture 范围。测试不修改已有站点数据。

浏览器可通过 `MOSAIC_CHROME_PATH` 指定 Chromium/Chrome 可执行文件；macOS 上优先使用本机已安装的 Chrome for Testing。未配置时使用 Playwright 的 Chromium。截图保存在 `docs/history/public-build/screenshots/mosaic-admin-foundation/`。

Core fixture 使用完整 TypeScript emit，保留 TypeORM 引用类型别名的装饰器元数据；不能改为 transpile-only 后把缺失的类型信息当作 SQLite 模型错误。已有 API 类型诊断进入独立测试日志，fixture 可运行不代表 API 全库类型检查通过。Playwright 辅助启动器使用 CommonJS，避免此工作区中的 CommonJS 测试转换与 `.mjs` 混用。

文章编辑、媒体上传、站点配置、译文管理和完整用户/供应商管理分别由 T05–T08 继续交付。需求与验收边界见[后台基础交付记录](../../openspec/changes/archive/2026-10-06-public-build-admin-foundation/verification.md)。

## 认证管理

`/auth-providers` 为超级管理员提供来源接入与配置、供应商检查、方式导入、项目发布、状态/会话处理，以及用户目录、归档恢复和争议审查。目录/凭据的安全约束由 Core 校验。

C 端通过 `@optimus/auth-sdk` 或 `@optimus/auth-ui` 消费项目的 realmKey；公开按钮预览使用实际 public-config，不靠后台示例数据。原生用户名只接受字母、数字与下划线。外部供应商的真实授权、邮件和短信需实际部署与供应商配置，不能以本地验收替代。
