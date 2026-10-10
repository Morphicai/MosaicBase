# 已替代草案

2026-10-10：原任务清单未完成，部分文字不可作为实现依据。当前四条闭环按 TASKS.md 中的 Public Build 基础能力索引执行。以下保留原始未完成事实。

# Tasks：i18n 管理页对齐老后台

✅ 已有：namespace 列表、entries 分页/搜索、新建/编辑/删除、缺失 locale 高亮、import/export、缺失 locale 横幅、BFF 路由、Core 端点。

## 待补

- [ ] 新建/编辑 Dialog：locale TextArea 范围从「zhCN + enUS」改成全量——`['zh-CN', 'en-US'] 再加当前页里发现过的所有 locale`。
- [ ] 表格 locale cell：缺失时用 amber「缺」标记，替代现在的整行 amber 背景。
- [ ] 权限粒度：写操作单独 gate `platform:i18n:write`，替代全局 `canWrite` prop（PermButton 或手动 gating 均可）
- [ ] namespace 下拉里直接给一个"+新建 namespace"选项（一键写 slug 即建第一条键），不再只靠按钮弹窗
- [ ] 搜索输入回车即触发（不一定要点查询按钮）

## 不做

- AI 补全 / AI 翻译任何按钮或接口 —— 等 Agent 基建做好了再接
- Portal 其他文案位置 —— 本期只做到后台能管词条

## 验证

- [ ] 新建 namespace "portal-demo" → 新建 `blog.searchButton` zh-CN「搜索」en-US「Search」→ `/zh-CN/blog` 显示「搜索」、 `/en-US/blog` 显示「Search」
- [ ] 删掉 en-US 那一条 → Portal en-US 页 fallback 到「搜索」（zh-CN 铺路字 fallback）
- [ ] 导出 namespace → 清空 → 导入 → 词条恢复
- [ ] 没有 `platform:i18n:write` 权限的用户无法新建/删除/import（403）
- [ ] `optimus-api` + `optimus-next` + `mosaic-admin` tsc 全部无新增错误
- [ ] `optimus-api` i18n 单测通过；{ Portal、} Portal jest 19 suites 通过
EOF
