# Design

## Context

见 proposal。icon 是本地图标 key，slug 表示跨供应商的登录方式，connectionKey 表示实际发布路径。公开目录已有严格字段校验。自定义 React 组件仅由部署代码注册。登录页和 dialog 共用 AuthPanel。

## Goals / Non-Goals

目标：保持平台中立、SSR 可用和适配器步骤自主，提供可识别按钮和独立的内容区域。
范围外：新认证方式、远程脚本/iframe、账号归属修改、供应商管理配置。

## Decisions

1. 新增可选 `logo: { url: string; darkUrl?: string }`。接收 HTTPS 或根相对图片路径；禁止认证信息、query/hash、协议相对 URL、脚本或 inline SVG。适配器目录→公开描述→SDK 原样传递，平台不识别品牌。icon 继续仅表示本地图标 key，不作为 URL 别名。
2. `AuthMethodIcon`：应用 renderMethodIcon 覆盖（返回 undefined 表示默认，null 表示隐藏），适配器图片，slug 标准图标，icon 本地 key，通用图标。固定尺寸、object-fit、装饰性 aria-hidden；远程图片失败回退静态图标。标准图标使用按名称导入的 Simple Icons，Google/Microsoft 保留彩色官方形状。
3. 输入内容在上、跳转图标在下。form/custom-ui 使用顶部 Tab；显式或 Realm 默认的输入路径优先，否则展示首个 form。即使 Realm 默认是 redirect，也先展示输入表单。只有 custom-ui 时显示已选 Tab 的开始按钮，点击 Tab/开始才创建事务。取消返回默认输入 Tab，多个同 slug 路径独立保留；底部仅显示图标，完整名称用于 aria-label/title。Tab 支持方向键/Home/End 聚焦、Enter/Space 激活，不因聚焦启动事务。
4. 自定义组件只被同一内容区域包裹，无嵌套卡片/弹窗。ErrorBoundary 与 Suspense 处理组件错误/加载；重试取消上一事务并重建。缺少组件显示用户可读说明，无技术 key。结束平台交接期间导航禁用，其他阶段允许切换且失效回调不能创建会话。
5. appearance 使用 CSS 变量提供 light/dark/system、card/embedded 和有限主题 tokens。变量同时作用于表单与组件容器，现有 slots/字段渲染保持有效。提供 renderMethodIcon；不新增固定认证步骤接口。

## Risks / Trade-offs

- 图片外部依赖 → 无 referrer、不携带凭据、失败回退本地图标；CSP img-src 由部署控制。
- 改选择器影响验收调用方 → 同步更新浏览器脚本，验证切换清空输入/取消事务。
- 组件执行错误不会被 Suspense 捕获 → ErrorBoundary 重试同时清理旧认证事务。
- 弹窗空间有限 → embedded 外观复用宿主边框，按钮可换行且触控目标保持 44px。

## Migration Plan

一起部署 contract/API/SDK/UI，构建并运行契约、公开 API、SSR 和浏览器验收。无数据库迁移或旧接口兼容层。回滚本次提交即可。
