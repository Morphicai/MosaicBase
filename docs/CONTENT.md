# 文章编辑与发布

后台文章管理需要`platform:content:read`和`platform:content:write`；匿名站点通过[业务SDK](SDK.md)读取已发布内容。草稿保存不会更新公开版本。分类和启用语言取自当前平台配置，媒体遵循[文件存储](STORAGE.md)的公开访问及引用保护。

## 编辑命令

下表路径相对Core的`/api`。Admin同源BFF使用`/api/articles`，字段要求相同；调用方不能让BFF替自己读取最新修订后强制提交。

| 操作 | 接口 | 必需控制字段 |
| --- | --- | --- |
| 创建草稿 | `POST /article` | UUID v4 `commandId`，以及正文、标题和分类 |
| 创建另一语言的译文草稿 | `POST /article/:id/translations` | `commandId`、`sourceVersionId`、目标`language`；原文不变 |
| 保存新快照 | `PUT /article/:id` | `commandId`、`expectedRevision`及修改字段 |
| 发布确认快照 | `POST /article/:id/publish` | `commandId`、`expectedRevision`、`versionId` |
| 撤下/删除/恢复 | `POST /article/:id/archive`、`DELETE /article/:id`、`POST /article/:id/restore` | `commandId`、`expectedRevision` |
| 永久删除未发布文章 | `DELETE /article/:id/permanent` | `commandId`、`expectedRevision` |
| 设置/取消计划时间 | `PUT /article/:id/schedule` | `commandId`、`expectedRevision`、明确的`scheduledAt`；取消传`null` |
| 复制历史内容为新草稿 | `POST /article/:id/version/:versionId/revert` | `commandId`、`expectedRevision` |
| 清理非引用历史 | `DELETE /article/:id/version/:versionId`或`DELETE /article/:id/version/drafts/bulk` | `commandId`、`expectedRevision` |

文章读取返回`editRevision/currentVersionId/publishedVersionId`。保留编辑开始时的修订；保存确认后采用响应中的新修订和`versionId`，发布明确指定该版本。发布只接受当前修订及当前确认快照，另一人插入修改后返回409 `CONTENT_REVISION_CONFLICT`，不发布另一人的草稿。控制字段缺失或非法返回400。

所有写入返回确认：`id/versionId/editRevision/publishedVersionId/language/translationGroup/status/available`。正文快照追加写，历史恢复也创建新版本。版本列表、读取和比较仍可使用；原版本创建、PATCH和`set-current`端点已移除。

译文创建也由Core使用一个稳定命令处理：复制指定快照，保留译文组，目标语言的slug冲突时尝试语言后缀，不自动发布。源快照后来被清理或源文章被删除，已提交的译文命令仍可回读原确认；目标被删除时返回`available:false`。BFF不拆成不同内容的创建请求重试。

## 失败和重试

每次用户意图生成一个UUID命令，网络失败或响应丢失后保留请求原文和同一个`commandId`重试。服务端按当前管理员及命令身份保存至少24小时的提交回执，不存正文或认证秘密。相同命令不同请求返回409 `CONTENT_COMMAND_CONFLICT`。其他管理员不能取得该命令的回执。

回执返回原提交确认，不以之后的当前草稿冒充结果。目标后续被删除或版本已清理时，原确认带`available:false`；重试不重建文章。超过回执保留期不保证创建命令仍可回读，已有文章的陈旧修订仍会被拒绝。

后台冲突时保留输入，可比较当前服务器内容；只有明确选择“使用服务器版本”才采用新内容与修订。首次创建结果不明确时暂时锁定输入，允许重试原请求，避免误建第二篇文章。SDK读取仍保持公开版本隔离。

## 授权预览

有读取权限的编辑者向Admin的`POST /api/preview-link`提交`articleId/versionId`。BFF验证文章和版本归属，再签发绑定`articleId/versionId/language`、独立受众及期限的短时凭据；URL不包含管理员会话。未保存的表单应先保存并采用实际确认版本。

预览只读取签发时的快照。后续保存或发布不改变其正文；签名错误、期限过期或跨文章/语言使用被拒绝。版本被清理时Core返回410，参考站点提示重新生成，绝不回退到当前草稿。页面保持`no-store/noindex`。旧的仅含文章ID的预览格式不再接受。

计划时间管理保留现有接口范围，不据此承诺定时发布调度已交付。默认生产组合与部署边界见[部署指南](SELF_HOSTING.md)。
