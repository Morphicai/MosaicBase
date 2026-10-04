# Proposal

## Why

首版需要统一品牌与可维护的组件基础，当前 Portal、后台和登录展示存在多套颜色、按钮和 Logo。以可运行的工作台范例验证设计语言，再用于各业务任务。

## What Changes

- 对外品牌确定为 Morphix，定位可自部署的内容与身份平台，提供自行绘制的 SVG 标识与 favicon。
- 新增独立设计包，基于 shadcn/ui 组合模式与 Radix 提供实际需要的按钮、输入、表格、状态和对话框。
- 采用浅色/深色语义变量及本地字体，交付可交互的代表性工作台和可读性/键盘/宽度验证。
- Portal 顶部/页脚与默认元信息使用新品牌，Auth UI 维持其独立供应商/交互协议。

## Capabilities

### New Capabilities

- `platform-design-language`: 统一品牌、主题、可读控件与交互预览的可观察行为。

### Modified Capabilities

无。认证方式、Session 与发布权限保持已有规范。

## Impact

packages/design-system、Portal 组件和样式、品牌资源、设计指南、持久设计上下文及任务进度。不会批量重命名内部包、数据库表或身份协议。
