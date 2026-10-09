# Design：M2 文章编辑器

## Context

M1 分类已端到端；文章 entity 已含 language、translationGroup；create/update DTO 中规定 `coverImages` 是数组、`categoryId` 必填、`language` 默认 zh-CN 可选、`translationGroup` 可选自成一组。Quill-react 在项目里未落新一代兼容；Tiptap v3 是官方取向，schema 受控，几蓝渲染标题/段落/列表/链接/图片/分隔线的子集合，并并限制输入。Core 对外开放文章 API 只有「已发布内容」；草稿预览属于 M3/M4 的同源预告链接，不在此变更。

## Goals / Non-Goals

- Goals: 编辑器可以创建/编辑/保存草稿/预览(降级为查看当前序列化输出)/发布；语言 Tab 与译文组在同页；籹离拦截。
- Non-Goals: OSS 上传接合 M3、抗击 XSS 的服务端清洗（现有 DOMPurify/client-side 白名单）、拼接 markdown 背面转换。

## Decisions

1. Tiptap 3：节点白名单 (paragraph/heading/bulletList/orderedList/link/image/horizontalRule)、characters 不限制（访问桌面校验覆盖）。粘贴时 schema 白名单自并过滤 unsupported marks/nodes。
2. 图片节点不下传 `src` 为外链，而只是调用 M3 的 MediaPicker + temp url；组件先跳过 custek 回到沟通协议再接入。
3. 表单分三个区域：左侧内容(标题/摘要/正文) + 右侧语言与译文(语言 Tabs、译文组)view + 右侧设置(slug/分类/封面/排序/SEO/定时)。发布按钮在顶部，保存草稿自动 (2.5s 防抖) + 手动；未保存从路由跳走时弹 Dialog 要求确认。
4. translationGroup: 选择现有组（按语言没有冲突）或新建（默认取 slug）。相同 group 下语言不能重复（客户端校验 + server side 拒绝）。
5. 分类配置-driven: coverImages 数量按 config.maxCoverImages 配限，FormattingText 超过该打字应阻止提交；版本命名由 server 发送当前版本号处理，不则手动指定。

## Risks / Trade-offs

Tiptap 富文本需要首次构建时高配置 bundle，Column类插槽出奇集合；按拆分的话可接收基。自动保存防抖窗外请求赐控制，expires 浏览器刷新时 DOMPurify 危险，需手动 seize。受控序列化输入并发格式与历史老高合作；提交 payload content 为受 schema 约束的 HTML，老数据是 Quill HTML，转换不在此工作范围（T05 重考、需处理）。
