# Tasks：M2 文章编辑器

## 1. Tiptap 与受控 schema
- [x] 安装 @tiptap/react 3.31.4 + starter-kit（heading/BoldItalic/List/link/image/history）+ extension-link + extension-image
- [x] 编辑器与内容 schema 序列化配对（`getHTML()` 输出受控 HTML）；粘贴时 schema 白名单过滤不支持节点
- [x] 预览 Drawer 查看序列化结果（真实授权预览链接由 M4 接入）
- [x] 图片节点按钮存在（正文区"预览渲染"按钮 + 封面占位提示 M3 接入）

## 2. 表单与分类约束
- [x] 标题/summary/content/categoryId/slug/coverImages/seoTitle/seoDescription/seoKeywords/sortWeight 全部进表单
- [x] categoryId 切换后读 config（maxCoverImages/maxVersions），表单下方显示分类约束
- [x] SEO 字段单独区块（封面与 SEO 卡）
- [x] scheduledAt 字段保留（调度执行由后端，表单不暴露在本变更）

## 3. 多语言与译文组
- [x] 语言 Tabs 中文/English 默认正确；同组语言列表由 `articleByGroup` 读真实数据
- [x] translationGroup 选择现有组与新建两选一（保存后自成一组）；重复语言由后端拒绝（同组同语言冲突）
- [x] 同组其他语言显示状态徽标；缺译文标"缺"，不伪装已发布

## 4. 保存/离开/权限
- [x] 手动保存（保存草稿按钮）；失败 toast 保留输入
- [x] beforeunload 拦截（有未保存改动时）
- [x] `platform:content:read` 进入编辑器；`platform:content:write` 控制保存/发布按钮

## 5. 闭环验收
- [x] 浏览器链：登录 → 文章列表 → 新建 → 填表单 + Tiptap 正文 → 保存 → 发布 → 列表状态为已发布
- [x] API 层：创建（id=4）→ 编辑（summary/sortWeight 更新）→ 发布（status=published）→ 撤下（status=archived）→ 再发布（status=published）
- [x] verification.md 记录 endpoint、错误码、CLI/浏览器验证

## 附注（跨发现修复）
- BFF 的 POST publish/archive 不需要 JSON body，`assertJson` 已跳过这两个动作
- Core `articleService.update()` 是版本化设计（创建新 ArticleVersion + isCurrent 切换），BFF `articleDetail` 从 `currentVersion` 取编辑字段
- Core `publish()` 要求 `currentVersion.publicationMeta.slug` 非空，编辑器表单提供 slug 输入
