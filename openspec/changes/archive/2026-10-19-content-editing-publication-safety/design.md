# 文章编辑、预览与发布安全设计

## Context

基准与证据见[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md#2-调研结论)。现有currentVersionId/publishedVersionId已经隔离草稿和公开内容；新增能力应保留这条链路。当前版本PATCH、版本创建/恢复/切换、文章保存/发布/撤下/删除/定时设置是同一文章状态的潜在写方，不能只修改编辑器按钮。

## Goals / Non-Goals

目标：明确“我编辑的基线”“我保存的内容”“我确认发布/预览的版本”，并使过期操作拒绝、输入可恢复、响应丢失不重复提交。

不做自动保存、实时协同、历史比较大界面、定时发布新产品流程；保留现有受支持接口的业务效果，通过当前统一命令实现，不保留绕过前置条件的旧别名。

## Decisions

### 1. 内容快照和文章修订分开

- Article增加`editRevision int`，从1开始；管理读模型返回`editRevision/currentVersionId/publishedVersionId`。它代表文章可编辑状态，不等于版本序号、更新时间或MF版本。
- 所有内容版本的正文/标题/封面/SEO/publicationMeta创建后不可原地修改。版本status/isCurrent等投影仍可由文章事务维护。恢复历史内容通过复制成新快照，绝不修改或重新解释历史正文。
- 现有版本PATCH/创建/切换的调用方统一到文章命令；删除无必要的原地修改端点。版本列表/读取/比较和恢复业务保留；每个ID必须验证属于路由文章，不能仅按versionId操作。
- 所有会改变文章当前/公开状态、历史可恢复集合或计划设置的受支持写路径参与相同文章CAS。分类/站点语言规则仍实时校验；清理历史版本保留current/published，预览目标被清理则明确失效，不改指向新版本。

### 2. 明确控制协议

| 行为 | 用户意图与必需输入 | 返回 |
| --- | --- | --- |
| 创建 | `commandId`与文章内容 | articleId/versionId/editRevision及规范化结果 |
| 创建译文 | 源articleId、`commandId/sourceVersionId/language`，不修改源文章 | 新译文article/version/revision；重试先读回执，不依赖源仍存在 |
| 保存 | `commandId/expectedRevision`与内容 | 新versionId、新editRevision |
| 发布 | `commandId/expectedRevision/versionId` | 确切publishedVersionId及新修订 |
| 撤下/删除/恢复/计划变更 | `commandId/expectedRevision`及必要目标 | 确定结果及新修订 |
| 生成预览 | articleId/versionId及当前读取权限 | 绑定版本与语言的短时签名URL |

沿用已有文章资源地址；发布请求新增明确body，不增加“自动发布最新版本”别名。publish仅允许该文章当前可确认快照且修订未变；读到B的新草稿后A必须比较并重新确认。发布同一快照的显式重复命令可幂等确认，不能重新生成无意义内容版本。

前置值缺失/格式非法400，陈旧状态409 `CONTENT_REVISION_CONFLICT`，越权403，已删除/不存在按404/410的具体资源语义处理。冲突只返回当前修订及有权可见的标识，不自动替换用户正文。

### 3. CAS与媒体引用原子

现有StorageTransactions用于媒体引用/删除一致性；保存仍在此短事务内完成。CAS更新文章行后，所有读取通过同一个manager进行，随后校验资源引用、插入快照、变更指针及回执；任何失败一起回滚。网络/签名URL读取不进入事务。

```text
mutate(actor, commandId, request):
  authorize current actor; canonicalize and digest validated user intent
  short DB write transaction:
    replay actor+commandId receipt only if digest matches
    conditionally advance article.editRevision = expectedRevision + 1
    if affected != 1: reject conflict without inserting a version
    validate current category/language/media through same manager
    append immutable version or update publication pointer to explicit versionId
    insert committed command receipt
  return the actual committed acknowledgement
```

SQLite协调见总方案连接级规则。MySQL使用真实条件更新/事务，不把进程互斥当成跨连接原子性。发布、撤下等原先独立queryRunner写方必须迁到同一媒体引用与文章CAS边界，避免删除/发布交错绕过检查。

### 4. 仅数据库命令回执

采用小型`op_content_write_receipt`：actorId+commandId唯一、包含动作/目标/意图的请求digest、原提交结果（含articleId和结果版本/修订）、过期时间，至少24小时。与内容写入同事务；不存正文、JWT或秘密，不复用对象存储journal，也不引入worker/租约。

重试先验证当前权限，再读回执；相同命令不同请求409。回执返回原操作确认，不把后来的current版本冒充原保存结果；目标后续已删除/清理时返回已提交的确认及不可再读取状态，不重建内容。过期后的旧前置修订仍不能覆盖新状态。建库字段、唯一约束及过期查询索引通过现有迁移实现并在SQLite/MySQL验证。

### 5. 预览绑定版本

签名载荷为`aud=article-preview/articleId/versionId/language/expiresAt`（aud为独立字段，不是路径），校验HMAC、期限和版本归属。Core按该快照投影，不再读取“此时current”。后来的草稿不会使A的预览变成B的内容。已清理版本返回明确410/重新生成提示，不回落当前稿；生产签名秘密、no-store/noindex和匿名公开隔离保持。旧articleId-only预览格式不保留，仓库BFF、Portal、脚本同步更新。预览凭据不返回管理员JWT。

### 6. 操作者体验

409保留表单/命令上下文，显示“服务器已有更新”，可查看有权限的最新内容并明确选择重新加载；不自动覆盖或自动重试写入。先解决并发，再考虑自动保存。保存或发布响应丢失沿用原commandId，用户修改内容则产生新commandId。忙碌期间输入、关闭与重复提交受控，晚响应不得替换较新操作结果。

## Risks / Trade-offs

- 版本改为追加写会改变旧后台内部调用，必须盘点并同步；不因旧UI未作为默认入口而保留危险旁路。
- 文章修订统一覆盖同一文章的状态变化，可能产生可解释的额外冲突；优于把公开状态和正文分成无法确认的两套基线。
- 有限版本保留可能使未过期预览的目标已清理，明确提示失效；本轮不建立预览租约/无限历史保留。
- 单Core/SQLite是主要验收组合，独立MySQL连接竞争验证CAS；不扩大完整MySQL/PostgreSQL部署承诺。体验库不执行本方案迁移或清理。
