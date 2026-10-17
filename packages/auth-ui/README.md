# @mosaic-base/auth-ui

基于 Realm 公开配置的 React 登录 UI，支持 form、redirect 和部署代码注册的 custom-ui。

当前workspace构建来源及SDK分工见[接入入口](../../docs/SDK.md)，不假设公共npm已发布对应版本。Portal `/docs/api/auth` 提供当前中英示例及请求级服务端边界。

```tsx
import { AuthProvider, AuthPanel } from '@mosaic-base/auth-ui';

// client comes from the application’s selected Auth MF.
<AuthProvider realmKey="default-client" client={client}>
  <AuthPanel appearance={{ theme: 'system', variant: 'card' }} />
</AuthProvider>
```

- 品牌图标按 slug 解析，支持适配器 logo、加载失败回退和应用 renderMethodIcon 覆盖。
- 输入方式使用顶部 Tab，表单在上方，跳转方式以纯图标按钮放在下方；支持键盘切换和窄屏展示。
- appearance 提供 light/dark/system、card/embedded 及有限 CSS 主题变量。
- 自定义 React 组件自主控制步骤；Auth UI 负责选择、加载、返回、错误兜底和可信会话交接。
- AuthProvider 必须显式接收 client（SSR/bootstrap 可为 null），不创建默认 SDK，实例释放由宿主负责。
- SSR 不创建自定义认证事务；SDK 不依赖 React 或浏览器。

完整契约、示例与验收见 [展示与定制](../../docs/AUTH_UI_PRESENTATION.md) 和 [三种登录方式](../../docs/AUTH_LOGIN_MODES_DESIGN.md)。

验证：`pnpm --filter @mosaic-base/auth-ui build`、`pnpm --filter @mosaic-base/auth-ui test`。
