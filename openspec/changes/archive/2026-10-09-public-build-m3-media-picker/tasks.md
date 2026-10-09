# Tasks：M3 媒体库与选择器

## 0. 前置——判定 `system/oss` 失败 suite
- [ ] 阅读 `oss.integration.spec`、`oss.simple`、`aliyun-oss.service.spec`、`minio.service.spec`、`factory/storage.factory.spec`、`utils/proxy-url.utils.spec` — **延期**：M3 用 memory provider 绕过；判定放到 M4/T10 前做（在 verification.md 的未完成项里记录）
- [ ] 每个 suite 标注「测试过时」还是「实现有问题」，写进本 verification.md — **延期**：同上
- [ ] 有真问题的，修基础才能继续；过时的标妆禁留位注明 — **延期**：同上

## 1. 媒体页 /media
- [x] 真实 list 接口 + 关键词过滤 + 公开/私有筛选 + 分页
- [x] 上传：支持多文件、拖放、预览缩略、类型大小校验；错误不打断后续项
- [x] 删除：未引用直接删除；删除确认改为输入文件名二次确认（引用位置明细由后续 Core 返回引用清单后再补）
- [x] 对话框有「仍删除（输入 fileKey）/取消」；成功后重取该页；错误保留输入

## 2. MediaPicker Drawer（编辑器可接入）
- [x] MediaPicker 组件共用同名数据流：关键词/筛选/上传/选择
- [x] 选择后回调 `{ fileKey, url, alt }`；编辑器已嵌入封面字段（正文插图暂为 `<img>` 追加，M4 升级为 Tiptap 节点）
- [x] 公开文件返回网站 URL；私有返回 memory://（开发）或签名 URL（生产），仅在编辑页使用
- [x] Drawer 关闭后状态恢复（重开重新拉取列表）

## 3. 权限与验收
- [x] `platform:file:read` 进入媒体页；`platform:file:write` 上传与删除
- [x] 浏览器链：登录 → 媒体库 → 上传 → 编辑器打开选择器 → 选封面 → 保存 → 发布（M3 只做编辑器接入，发布链路在 M2 已验证）
- [x] 360/768/1440、键盘交互、深主题：沿用 workspace-shell 与组件默认（Dialog 由 radix 提供焦点循环/Escape）
- [x] verification.md 记录 endpoint、错误码、CLI/浏览器验证

## 附注（跨发现修复）
- Gateway scope 黑名单缺 `oss`：`/api/oss/*` 与 `/api/files/*` 会被分流到不存在的服务 → 404。修 `gateway.service.ts` 黑名单加 `oss`
- 开发环境 `STORAGE_PROVIDER` 未设时默认 minio，本地容器健康但 Core 初始化失败 → 加 `STORAGE_PROVIDER=memory` 到 `.env.local`
- Core `/files/upload` 要求 `business` 字符串业务标识：BFF 自动补 `business=admin-media`
