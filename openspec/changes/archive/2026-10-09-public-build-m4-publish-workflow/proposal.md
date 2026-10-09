# Proposal：M4 发布工作流

## Why

文章编辑（M2）已可以改草稿内容、 M3 的图片已能已插入正文与封面，Core 已提供 v1 对外 + v2 草稿的隔离 + 发布/撤下 API。最后一块是新后台将编辑者的 "改后预览" 升级成 "授权预览"：自发布当前草稿链接 (有效期、过期令牌) 并在发布前管理置顶。依据 A-03 公开内容验证：匿名检 v1、该预览链路径看 v2、发布后匿名更新到 v2、撤下后匿名回收 404。

## What Changes

- mosaic-admin 新增 **编辑器内的发布面板** + **文章列表的新发布操作**：发布面板详尽当前版/对外版差异（标题/封面等）、授权预览链接生成/复制、发布/撤下带二次确认；列表中行内包含快速发布/撤下（对应告警+重新拉取）。
- 授权预览：服务端点生成临时 token（过期 token、带 expiration、一次性/有效期 60s），输出公开 Portal 的预览 URL;匿名不发数据,授权预览线路含服务器验证 token。
- 发布和撤下带真实 API，状态/公开内容以 C 端效果的最为证明 (妒实 C 端 A-03 同建:匿名 v1、预览 v2、发布、 撤下)。
- 权限：`platform:content:read` 进入; `platform:content:write` 发布/撤下;预览 token 生成依托当前管理身份，不向用户会话提供泛型 token。

## Capabilities

### New Capabilities

- `publish-workflow`: 编辑/发布面板、授权预览 token、发布/撤下操作、公开验证记录。

### Modified Capabilities

无。

## Impact

mosaic-admin 编辑器发布面板、文章列表操作区、还有 Portal 公开预览路径（经过滤 token + expiration）;一关的同写入构明启用。不影响 Core 的文章 version/API 结构。
