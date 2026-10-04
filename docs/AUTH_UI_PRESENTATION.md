# Auth UI 展示与定制

日期：2026-10-04。实现：`packages/auth-ui`；正式规范：`openspec/specs/auth-ui-presentation/spec.md`；已完成变更归档：`openspec/changes/archive/2026-10-04-auth-ui-presentation`。

## 1. 职责

| 模块 | 职责 |
| --- | --- |
| 适配器 | 返回 name、slug、本地图标 key、可选 logo、mode 和 form/ui 描述；控制认证步骤 |
| API | 验证公开元数据、发布独立 connectionKey；公开目录不携带凭据 |
| SDK | 原样传递公开描述和认证调用；不选择图片或执行 React/DOM |
| Auth UI | 方式选择、Logo 解析、主题、同一面板内容区域及事务交接 |
| 自定义组件 | 自身布局、输入、等待、重试和供应商步骤；完成票据交给平台验证 |

Logo、slug 和名称只用于展示，不是身份信任证明。项目 Logo 用 `slots.header` 提供，与登录方式 Logo 分开。

## 2. 登录方式 Logo

```ts
{
  connectionKey: 'company-google', // 实际发布路径，发起认证使用它
  slug: 'google',                  // 跨供应商的登录方式标识
  name: 'Google · Company',
  icon: 'google',                  // 本地图标 key，不是 URL
  logo: {                         // 可选，适配器拥有这份元数据
    url: 'https://assets.example/google.svg',
    darkUrl: 'https://assets.example/google-dark.svg',
  },
  mode: 'redirect',
}
```

解析顺序：应用 `renderMethodIcon` → 适配器 logo → 标准 slug 图标 → 本地 icon key → 通用图标。

常用社交品牌、邮箱、手机号、用户名密码及 Passkey 有静态 SVG。Google/Microsoft 使用彩色图形；其它单色品牌跟随文本颜色。相同 slug 的多条路径分别显示，不合并 connectionKey。未知 slug 仍可使用供应商图片或应用覆盖。

公开 Logo 允许 HTTPS 和根相对图片路径；不接收用户信息、query/hash、协议相对地址、脚本或内联 SVG。图片仅通过 img/picture 加载，不注入 HTML，不发送 referrer；失败回退本地图标。部署可用 CSP `img-src` 限制图片来源。根相对路径以使用组件的应用 origin 为准。

## 3. 应用外观

```tsx
import { AuthPanel } from '@optimus/auth-ui';

<AuthPanel
  appearance={{
    theme: 'system',        // light | dark | system；SSR 用 CSS 媒体查询
    variant: 'embedded',   // card | embedded
    variables: {
      accentColor: '#2155a5',
      borderRadius: '8px',
      fontFamily: 'inherit',
      spacing: '24px',
    },
  }}
  renderMethodIcon={method => {
    if (method.connectionKey === 'company-sso') return <CompanyIcon />;
    return undefined;      // 使用默认解析；null 明确隐藏图标
  }}
  slots={{ header: <ProjectLogo />, footer: <PrivacyLinks /> }}
/>
```

额外变量：textColor、mutedColor、backgroundColor、inputBackgroundColor、borderColor。外层 `style` 仍可直接覆盖布局，fieldRenderers/renderField 继续定制字段。embedded 移除卡片背景、边框、阴影和外层 padding，由宿主提供表面。

`AuthMethodIcon` 可单独导入，供应用自定义按钮使用。覆盖图标是装饰内容，不放入额外的可交互按钮；方式按钮的文字负责无障碍名称。

## 4. 自定义组件展示

输入方式使用顶部 Tab，输入内容在上方，跳转方式以纯图标按钮放在下方。显式指定或 Realm 默认的输入路径优先，否则选择首个 form；Realm 默认路径为 redirect 时仍优先展示输入表单，不自动跳转。custom-ui 需要点击 Tab 或开始按钮，不因目录存在而自动 begin；只有自定义方式时，初始 Tab 先显示开始按钮。

选择 custom-ui 后，在 Tab 下方的同一内容区域显示组件。组件不被默认 form 包裹，不新增弹窗，不要求统一步骤 Hook。取消成功正常回到默认输入 Tab；切换方式不保留之前的敏感输入。

Tab 支持方向键、Home/End 聚焦，Enter/Space 激活；聚焦不发起认证。窄屏 Tab 可以横向滚动，图标自动换行。底部图标保留完整的 aria-label/title，同一个品牌的多条 connectionKey 不合并。按 mode 区分内容和跳转，不在平台中增加供应商品牌判断。

本地注册继续使用：

```tsx
const loginUi = createLoginUiRegistry();
loginUi.register('supplier.login', lazy(() => import('./SupplierLogin')));
<AuthProvider realmKey="default-client" loginUi={loginUi}>
  <AuthPanel />
</AuthProvider>
```

加载/启动显示安全占位；未安装显示用户可读说明；组件渲染失败被错误边界捕获，并取消旧事务。重试重新挂载并创建新事务。React.lazy 自身缓存的导入失败可能需要刷新页面才能重新下载组件。

组件自主使用 bridge.invoke/onReady/onCancel。在最终平台交接期间禁用返回；其它阶段可以离开，失效回调不能完成登录，晚返回的动作会再次清理旧事务。成功仍以平台 Session 查询为准。

## 5. 验收与体验

- 正常项目登录页：`http://localhost:8086/auth`，使用真实 Realm 公开配置。
- 开发者展示页：`http://localhost:8086/examples/auth-custom-ui`，可切换主题和 card/embedded。它同样读取真实目录；没有注册到目录的示例不会凭空成为生产登录方式。
- `pnpm --filter @optimus/auth-ui test`：SSR、字段渲染、Logo、应用覆盖和主题检查。
- `node scripts/auth-login-modes-ui-e2e.mjs`：真实页面 + 明确的 API fixture，验证 Logo、同 slug 路径、自定义组件、取消、迟到响应、异常与重试。
- `node scripts/auth-form-ui-e2e.mjs`：真实 dev 的邮箱/用户名切换和 fixture 多步表单。

本轮不修改用户、供应商凭据或数据库；截图与报告保存在 `.dev/auth-acceptance/login-modes-ui`。

2026-10-04 验收：Provider Contract 33、SDK 24、相关 API 41 项通过；SSR 9 项检查、自定义展示浏览器 10 项和表单浏览器 5 项通过；Auth UI 构建、Next 类型检查与 OpenSpec 校验通过。浏览器图片与自定义组件分支使用明确的 fixture，真实 dev 部分验证目录和邮箱/用户名切换，不代表重新完成所有真实第三方授权。

同日按反馈调整为顶部输入 Tab、下方图标区后：SSR 11 项、自定义展示浏览器 11 项和表单浏览器 5 项通过；Auth UI build、Next tsc 与 OpenSpec strict 通过。真实 dev 桌面与 320px 手机号 Tab 截图已核对，无水平溢出；截图存于 `.dev/auth-acceptance/tab-layout`。

全库 API 类型检查仍有现存 Sentry/TypeORM 类型冲突、过期 OSS 测试引用等错误，未作为本轮通过的检查。`auth-portal-fixture-e2e.mjs` 已同步当前字段与按钮选择器并通过语法检查；它要求最新 Next 生产构建，本轮使用 dev 验收脚本完成相同展示范围的验证，没有运行这份生产 fixture。

## 6. 参考

- [Clerk 组件外观配置](https://clerk.com/docs/react/guides/customizing-clerk/appearance-prop/options)：主题、嵌入外观和按钮展示参数。
- [Clerk 自定义 UI](https://clerk.com/docs/guides/development/custom-flows/overview)：预制 UI 与完整自定义并存。
- [Auth0 自定义连接](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers/oauth2)：连接名称和图标元数据。
- [Google 品牌指南](https://developers.google.com/identity/branding-guidelines)：正式图标和按钮品牌展示。
