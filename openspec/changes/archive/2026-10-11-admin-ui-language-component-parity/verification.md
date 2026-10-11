# Verification

2026-10-11，范围为 mosaic-admin 实际工作区的中英文静态文案、标准控件和表格。截图参考为运营账号页；不修改体验数据库、业务内容或账号。

## 根因与修正

- 表格原本已经使用 shadcn Table，但本地 TableHead 删除了默认高度和纵向留白。原浏览器实测 20.5px；恢复 h-10 和 py-2，各页表头浏览器检查不低于 39px（标准 40px）。保留已要求的左右内边距。
- 界面语言机制存在，账号/角色/媒体/分类/文章编辑/站点页仍硬编码中文；真实页顶部标题还复用了旧 /demo 标题。改为本地中英文静态字典，服务器与客户端接收同一语言；内置默认应用菜单本地化，自定义服务标题保留。
- 普通 Select/Checkbox/浏览器 confirm、摘要 textarea、搜索框与站点标签按钮混用原生控件和自写样式。使用官方 Radix shadcn Select/Checkbox/AlertDialog 与已有 Input/Textarea/Tabs/Button；移除过期 mosaic-ui 扫描。媒体按钮调整为实际卡片尺寸，避免默认按钮高度裁切；保存栏取消负外边距。
- 账号和角色弹窗补明确字段标签与可滚动高度；账号自身的启停/删除按钮按统一字符串 ID 判断，避免数字 ID 导致自操作入口误显示。

## 实际检查

- `check:admin-ui` 通过：33 个真实工作区/组件文件，中英文键和占位符一致、无裸基础控件或硬编码中文界面文案（原生语言名豁免）。审计说明见 docs/public-build/ADMIN_UI_COMPONENT_AUDIT.md。
- 后台 typecheck、production build、BFF 15 项测试、check:docs 和 diff 检查通过。
- 正式构建 + 完整 Core + 独立 SQLite 浏览器验收 21 项通过：10 页英文文案和表头/控件、当前身份、Select 键盘和 Escape 焦点、状态筛选、英文账号弹窗/字段标签及取消、AlertDialog 删除取消焦点、站点 Tabs/Checkbox、切换语言保留未保存文章、中文/英文及浅深截图、360px 无页面溢出，以及只读 API 拒绝和普通管理员认证控制面拒绝。
- 证据：`mosaic-foundations-f5CirG` 临时目录的 result.json 与页面截图；原始截图在 `mosaic-foundations-pQGhOW/users-before.png`。复审了账号、媒体、站点和窄屏图片，不以代码推测样式。

## 验收过程与限制

开发模式首次编译导致安装/页面请求超时，最终改用 production build 验收；保留页面异常和水合错误断言。Core fixture 可选择已构建 AppModule，使用生产 TypeScript emit 的完整元数据，仍保留默认源码加载路径，不使用 transpile-only。

Radix 为表单生成的 aria-hidden 原生 Select/Checkbox 属于官方实现，浏览器检查区分隐藏控件与可见裸控件；source guard 仍禁止实际工作区直接写它们。

用户数据、原生语言名、供应商自报字段说明和外部子应用不自动翻译；旧 /demo 外观稿不作为真实工作区验收。Tiptap 是编辑内核，不是自行替代 shadcn 基础控件。全库 API 类型检查、外部授权和公开部署不在本次 UI 检查范围。
