# Tasks：M5 站点配置界面

## 1. 接口与数据流
- [x] `/api/site` GET（platform:document:read）读完整 SiteConfig（含各语言 copy）
- [x] `/api/site` PUT（platform:document:write）整体写入，后端 parseSiteConfig + 公开媒体校验
- [x] 页面加载默认取全部配置；加载失败/越权/无权限各自展示

## 2. 站点配置表单
- [x] 品牌：站点名称、Logo（媒体选择器）、公开地址（URL）
- [x] 首页：欢迎区标题/介绍/按钮/3 条亮点、首页图（媒体选择器）、按语言切换
- [x] 导航：按语言编辑导航链接（最多 8 条；空字段保存允许）
- [x] 页脚：按语言编辑页脚文本 + 页脚链接（最多 8 条）
- [x] SEO：默认标题/默认描述/索引图片（不分语言）
- [x] 语言：默认语言选择、启用语言多选（缺 copy 不伪装已启用）

## 3. 写入与生效
- [x] 保存失败保留输入（表单字段不清空）
- [x] 保存后刷新站点配置数据（router.refresh）
- [x] 浏览器闭环：登录 → 站点页 → 首页 Tab → 改标题 → 保存 → Portal 首页即时用新标题

## 4. 权限与验收
- [x] `platform:document:read` 控制进入；`platform:document:write` 控制保存按钮
- [x] 360/768/1440 布局沿用 workspace-shell 断点；表单可键盘操作
- [x] verification.md 记录 endpoint、错误码、CLI/浏览器验证
