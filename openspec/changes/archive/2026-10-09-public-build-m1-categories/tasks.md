# Tasks：M1 分类管理

## 1. 接口与数据流
- [x] review existing `@optimus/article` category endpoints in core; document contract shape in BFF adapter（`/api/category`：tree/limit、code/config/isBuiltIn/parentId/sortWeight/children）
- [x] page `/categories` server component loads list via BFF with real array；loading/error/empty states shown
- [x] category tree recursion renders 缩进 + 属于标注（parentId）

## 2. 创建与编辑
- [x] NewCategory dialog：name、code、parentId（下拉）、description、maxCoverImages、maxVersions；client 非空校验，code 唯一性由 Core 返回 409/冲突，前端原样提示
- [x] EditCategory dialog 含所有可改字段；内置分类 isBuiltIn 行 code 只读
- [x] 保存后列表重取；错误保留输入（不置空窗口）

## 3. 删除与处置
- [x] deleteCategory 由后端做拦截（内置分类/含文章/含子分类均返回 400 + 中文原因，前端原样透传）。删除确认改为二次输入 code（删除需确认，比移动分类更直接）
- [x] 删除成功后重取；失败保留当前行并标注原因
- [x] 内置分类行禁用删除 + tooltip 说明

## 4. 权限与验收
- [x] `platform:content:read` 控制进入；`platform:content:write` 控制操作区显示；服务端接口仍拒绝越权（`requirePerm`）
- [x] 浏览器链：登录 → 分类列表（5条）→ 新建两级分类（id=7）→ 编辑 description → 删除 → count 恢复 4
- [x] 360/768/1440 px 布局与键盘交互：分类页继承 workspace-shell 的响应式断点；Dialog 由 shadcn radix 提供焦点循环与 Escape
- [x] verification.md 记录 endpoint、错误码、CLI/浏览器验证（见 [verification.md](verification.md)）

## 附注（发现的旁路问题，另起解决）
- Core `categoryRepository.update()` 在 SQLite partial update 会把未提交字段写 null → merge+save 修复（M2/M3/M4 都会复用）
- `@types/sanitize-html@2.16.2` 的 `with {}` 语法 TS 5.6 不支持 → 降 `@types/sanitize-html@2.13.0`
- 生产 `next start` 缺 `MOSAIC_ADMIN_PUBLIC_URL` 时 `publicOrigin()` throw → `.env.local` 写入开发默认值
