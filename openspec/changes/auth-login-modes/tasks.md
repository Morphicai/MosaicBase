# Tasks

## 1. Contract and modes
- [x] 1.1 统一 mode=form/redirect/custom-ui、custom UI 描述和动作结果契约，Contract 测试拒绝旧模式、远程组件和敏感公开输出。
- [x] 1.2 同步所有部署适配器、公开目录、SDK、后台调用方与现有脚本，构建及旧登录回归验证只输出三种 mode。

## 2. Runtime handoff
- [x] 2.1 增加固定事务的 Driver.invoke 与动作 API，验证 owner、来源、尺寸、请求预算、并发和未部署动作处理。
- [x] 2.2 实现服务端身份快照与一次性完成票据，HTTP/SQLite 验证错误 owner/跨事务/重放/来源变化不签发 Cookie，成功经过 RCAM/Session。
- [x] 2.3 实现取消和清理，测试取消后动作、票据和迟到通知不可建立 Session。

## 3. SDK and UI
- [x] 3.1 SDK 私有保存事务 owner，提供 invoke/finish/cancel 通用能力，测试不泄露临时凭据到状态、只有 Session 验证后发事件且不依赖 DOM/React。
- [x] 3.2 auth-ui 实现本地登录组件注册与独立 CustomLogin 实例，验证缺失组件、组件取消/切换/迟到响应和 SSR 安全占位。
- [x] 3.3 默认 AuthPanel 按三种 mode 承载 form、redirect、自定义组件，真实 dev 页面与浏览器 fixture 验证现有邮箱表单及自定义交互。

## 4. Acceptance and documentation
- [x] 4.1 编写可复用第三方自定义 UI 示例并以测试适配器完成 API/SDK/UI 验收，不以 fixture 代替真实扫码能力。
- [x] 4.2 更新当前架构、技术文档、示例及 OpenSpec，执行定向构建/测试、验收与 spec 校验；记录真实 Supabase 用户手工登录证据和无数据清理影响。


## 验收记录

- Contract 30、SDK 23、后端定向 117（含 18 项 HTTP/SQLite）、管理台 26、CLI 18、业务 SDK 2 项通过。
- Contract/SDK/Auth UI 构建，API tsconfig.build 与 Next TypeScript 检查通过。
- 真实 dev 邮箱选择、表单切换检查通过；浏览器 fixture 的供应商自主管理、自定义组件缺失、取消、迟到响应、动态 Form actions 通过。
- SSR 本地 renderer、slot、主题、custom-ui 安全占位与未安装组件通过。
- 实际 `/auth` 与管理台入口 HTTP 200，公开配置只包含 form/redirect，无旧 interaction 字段；custom-ui 通过示例及测试适配器验收，不创建实际生产供应商配置。
- 未新增真实扫码、邮箱 OTP/Magic Link；现有 Supabase 手工登录证据与供应商账号保留，无数据库清理或迁移。
- 具体日志与截图位于忽略目录 `.dev/auth-acceptance/login-modes-*`；测试供应商证据不冒称外部真实认证。
