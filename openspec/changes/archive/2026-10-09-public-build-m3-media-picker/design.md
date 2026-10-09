# Design：M3 媒体库与选择器

## Context

Core 已有 `POST /oss/upload`、`GET /oss/list`、`DELETE /oss/:id`、`GET /oss/:id/content`（私有行签名 URL 代替流），外加上传类型白名单与大小上限，accessType 区分 public/private。编辑器目前未做图片选择器；务 of 获取临时 URL 并受 DOMPurify 白名单 Robots，而不是直连啊。执行计划将默认文件改为内置本地文件系统 provider（write-file-atomic/HMAC），但此变更只做**用 oss.service.ts 现有 provider** 的功能：uestatos 自足的定义服务被切换为 local provider 时，mosaic-admin 逻辑无分歧。

## Goals / Non-Goals

- Goals: 上传、浏览、选编入正文/封面。删除前有引用提示。
- Non-Goals: 内置本地文件系统 provider 的实施（T02/T09 困难）；OSS service 重构。

## Decisions

1. MediaPicker Drawer 与 `/media` 共用一份数据流（读 list+upload），drawer 能重设列表关键词与上传直接进入列表。
2. 上传交互：点选取多文件(5MB、jpg/png/webp/gif) + drag-drop、即时预览、校验失败各自汇报 (ユーザー类型/大细)。完成后 con 显示并入列表首行。
3. 删除闸条件：服务端返回被引用数组时,Dialog 可开发两个按钮：「仍要删除（需输入名称）」与「取消」；未被引用直接行删除不需对话框。
4. MediaPicker 退出值是 `{ fileKey, url, alt }` 数组，编辑器直接插为 image node 或改 coverImages。删除后端已引用记录，M4 发布前验证会首次显示同一引组合与最新数据。
5. 公开文件 URL 接 `/oss/:id/content`；私有文件选择用签名 URL 接口；demo 演示里过滤插件 join faker, 本身不需要权限参数。

## Risks / Trade-offs

现有 `system/oss` 有 6 个失败 suite（供应商敏试、代理 URL 拼接、factory、aliyun/minio 等）。开始修改前必须判定这些 suite 是「测试过时」还是「实现有问题」——判明他是不是我对当前代码副本的异步屏障。失败 tests 不影响加密权限模型；若拒绝是「过时」则贴在任务区、自然递增即可。預计буд此验证 belong 在此差异,因为新功能可能显式使用这些 module。
