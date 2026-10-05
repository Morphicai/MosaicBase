# Morphix 品牌与界面规范（v1 交付，已废弃）

> **状态：已被替代，仅作历史记录。** 这是 `release/public-build-v0.1` 上的视觉方向，
> 配套的 `packages/design-system` 包**未纳入当前基线**——该视觉已被否决并重做。
> 本文不代表当前设计方向，不要据此实现界面。
>
> 仍然有效的需求是 [PB-01、PB-02](../../PUBLIC_BUILD_REQUIREMENTS.md) 与
> [T03 需求说明](../../public-build/tasks/03-brand-design-system.md)；
> 当前状态见 [现状总览](../../public-build/CURRENT_STATE.md)。
> 自 `docs/public-build/` 移入；旧路径不再保留：DESIGN_SYSTEM.md`。

对外品牌为 **Morphix**，定位“可自部署的内容与身份平台”。首版围绕官网、博客、内容、配置和用户工作流。内部包名、命令和身份协议保留现有技术标识，不因视觉品牌更名而重写账号模型。

## 使用者与设计方向

开发者负责部署与接入，管理员负责配置、身份和权限，编辑者负责把内容发布到自己的站点。界面应安静、清晰、可信，让状态、操作结果与下一步容易理解。

采用暖纸色、中性墨色与深绿强调。管理界面用明确的表格/表单层级，网站内容用更多阅读空间；不要把每个段落包成卡片，也不要使用装饰性指标、渐变文字或发光效果。

## 品牌资源

- `packages/design-system/`packages/design-system/assets/mark.svg``、`packages/design-system/`packages/design-system/assets/mark-dark.svg``：三条连接汇入同一结构，使用单色轮廓，在小尺寸仍可识别。
- `packages/design-system/`packages/design-system/assets/wordmark.svg``、`packages/design-system/`packages/design-system/assets/wordmark-dark.svg``：Manrope 650 字重导出的 SVG 路径，不依赖机器是否安装字体。
- `packages/optimus-next/src/app/icon.svg`、`packages/optimus-next/public/apple-touch-icon.png`、`packages/optimus-next/public/social-preview.png`。

标识周围保留至少半个标识笔画区域的空白，保持长宽比，不叠加渐变或改成第三方供应商标识。平台品牌与用户自己的网站 Logo 分开；站点替换入口由 T06 提供。

图形在仓库中自行绘制，字标从本地 Manrope 字体描边导出。字体为 OFL-1.1，相关声明见 `packages/design-system/`packages/design-system/THIRD_PARTY_NOTICES.md``。名称选择不构成商标独占性证明。

## 排版与颜色

| 用途 | 约定 |
| --- | --- |
| 界面与正文 | Manrope Variable；中文回退到设备上的清晰无衬线字体 |
| 内容型大标题 | Newsreader Variable；中文回退到设备衬线字体，管理表单不强制使用 |
| 主体字号 | 正文 16px，密集表格/辅助标签 14/12px，主要操作最小高度 44px |
| 间距 | 4px 基础单位；内容组之间留更多空间，组内标签/输入保持紧凑 |
| 主强调 | 浅色 `#1c6148`，深色 `#b1d4b5`；用于主要动作和焦点，不覆盖所有区域 |
| 表面/正文 | 浅色暖背景和深墨文字，深色墨绿灰背景和柔和浅文字 |
| 边界 | 装饰边线与输入边线分开；输入、焦点和文字需能辨识 |

颜色由 `packages/design-system/`packages/design-system/src/styles.css`` 维护，调用方使用 `background/foreground/card/primary/muted/border/input/ring` 等语义变量，不再维护另一份内联主题调色板。普通文本检查 4.5:1，大文本 3:1；状态必须同时有文字，不能只用颜色。

字体随锁定的 npm 包提供；生产构建不从 Google Fonts 在线下载。浏览器仍需从自身部署获取静态字体文件。

## 组件接入

共享包为 `@optimus/design-system`，使用 shadcn/ui 的组合方式和 Radix 对话框，源码由仓库维护。它面向 Web UI，Auth SDK 不依赖它。

```css
@import 'tailwindcss';
@import '@optimus/design-system/styles.css';
/* 按宿主 styles 文件的位置解析共享源码，以便 Tailwind 扫描类名。 */
@source '../../../design-system/src';
@custom-variant dark (&:where(.dark, .dark *));
```

```tsx
import { ThemeProvider, Button, Input, Label } from '@optimus/design-system';

<ThemeProvider>
  <Label htmlFor="title">文章标题</Label>
  <Input id="title" name="title" required />
  <Button type="submit">保存草稿</Button>
</ThemeProvider>
```

主操作使用 default，辅助动作使用 outline/ghost，危险动作使用 destructive。链接使用 `asChild` 包装真正的 Link；禁用的链接应由调用方处理可访问性，不把按钮 disabled 当作链接权限校验。

对话框必须有标题、说明和取消入口；用 Trigger/Close 组合保留焦点返回与 Escape。宽表格在自身容器滚动，长标题截断或换行但状态标签不得竖排。

Auth UI 使用宿主 `packages/optimus-next/src/lib/auth-appearance.ts`，页面、弹窗与嵌入使用同一组变量。顶部输入 Tab、底部社交图标和供应商自定义 UI 协议继续遵守 `AUTH_UI_PRESENTATION.md`；图标与品牌不授予身份信任。

## 预览与验证

Portal 的 `/design-system-demo` 是仅开发环境开放的组件预览，生产返回 404。数据留在页面状态，不操作真实内容或发起认证。它提供搜索/空态、草稿编辑、取消、主题与登录排列范例。

手动启动预览后运行：

```sh
PUBLIC_BUILD_PREVIEW_URL=http://localhost:18088 node node_modules/@playwright/test/cli.js test --config scripts/public-build.playwright.config.mjs
```

测试覆盖键盘/Escape/焦点返回、创建/筛选、实际 CSS 文本对比度及 360/768/1440 宽度。截图存于忽略的 `.dev` 目录，视觉检查仍需确认长文案与控件布局。此预览不证明内容发布、认证来源或整版后台已经交付。
