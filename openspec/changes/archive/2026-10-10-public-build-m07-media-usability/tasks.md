# Tasks：M07 媒体库可用性（原始文件名 / 筛选分页 / 复制预览 / 光标插图）

> 续 M06。目标：上传后的媒体能被找到、认出、复制、预览，并在文章里准确插入。

## 1. 原始文件名（Core）
- [x] migration：`op_sys_oss.original_name varchar(255) NULL`（`addPortableColumn`，SQLite/MySQL 同一路径；`down` 删列），含 migration 测试
- [x] `OssEntity.originalName`；`createFileRecord` 落库（取已 UTF-8 还原后的名字，截断到 255）
- [x] 存储键名保持安全字符不变，原始名只用于展示与搜索

## 2. 列表筛选与分页（Core，发现于核对：keyword/accessType/pageSize 全被忽略）
- [x] `FindOssDto` 增 `keyword`、`accessType`、`pageSize`；`findList` 支持 keyword（original_name / ossKey LIKE，转义 `%` `_`）、accessType、`size|pageSize`（上限 100）
- [x] 返回 `list/total/page/pageSize/totalPages`

## 3. BFF
- [x] `mediaList` / `mediaUpload` 映射 `originalName`；`fileName` 优先显示原始名，无则回退存储键名

## 4. 媒体卡片
- [x] 复制路径、复制完整链接（带剪贴板失败降级）、预览（图片大图 / 视频 / 音频 / 其它文件新窗口）、新窗口打开
- [x] 卡片显示原始文件名；所有操作是原生 `<button>`/`<a>` 并带 `aria-label`（键盘操作未单独测试）

## 5. 编辑器
- [x] 正文插图插入到光标位置（Tiptap Image 节点），没有焦点时插到末尾；默认 alt 取原始名去扩展名
- [x] 封面行为不变

## 5b. 验证中发现并修复的缺陷
- [x] 新建文章后立即点发布会按「新建」再创建一篇同 slug 文章，被 409 拒绝，发布静默失败（`mode` 在路由跳转完成前仍是 create）→ 表单记住已创建的 id，之后一律按更新处理
- [x] 插图后图片处于被选中状态，直接打字会把图片替换掉 → 插入后把光标移到图片之后的文本位置
- [x] 选择器只取第一页 12 条且无翻页 → 加翻页 / 回车搜索 / 空状态；私有文件在公开页面不可见 → 选择器中禁用

## 6. 验证
- [x] optimus-api / mosaic-admin tsc；migration 测试；findList 单元或集成测试
- [x] 真实浏览器：上传中文名图 → 列表显示中文名 → 搜索命中 / 未命中 → 公开/私有筛选 → 复制路径与预览 → 编辑器光标处插图 → 保存发布 → 匿名 Portal 显示
