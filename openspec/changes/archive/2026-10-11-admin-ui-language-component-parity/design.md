# Design

## Context

实际工作区 23 个文件含未本地化静态文案；现有控件混合应用内 shadcn、原生 select/checkbox、浏览器 confirm。截图对应 TableHead 丢失 h-10，浏览器实测高度 20.5px。

## Goals / Non-Goals

补齐真实工作区的中英文静态文案和可访问控件，保持权限和业务行为。用户数据、供应商返回的动态说明、第三方子应用和历史 /demo 外观稿不在自动翻译范围。

## Decisions

继续本地 JSON，服务器读取 Cookie，客户端 Provider 接收相同 locale/dictionary；共享文本插值仅处理静态界面文案，不接 CMS 或远程翻译。静态中文提取为语义键，不增加 UI 组件包。

Select、Checkbox、AlertDialog 从官方 new-york-v4 registry 采用当前 Radix 实现，复用已有依赖。表头恢复官方 h-10，保留用户要求的左右内边距。文件上传仍使用浏览器 file input，样式走 Input 或隐藏输入和 Button。

## Risks / Trade-offs

英文长度、弹窗焦点、表单 Select 取值、切换语言后的未提交输入需要实际浏览器检查。中英文页面截图与真实 DOM 尺寸验收在独立 SQLite 中执行，不改体验库。
