# 词条、站点与MF配置变更安全设计

## Context

[总方案](../../../../docs/history/research/BUSINESS_IMPROVEMENT_PLAN_2026-10-19.md)记录当前保存与缓存行为。复用已有事务导入、SiteConfig解析、MF目标校验、权限及媒体引用检查，不创建第二个配置中心。

## Goals / Non-Goals

目标是旧编辑拒绝、导入结果可预知、语言影响可确认和前台刷新可解释。不改变merge/replace含义、zh-CN词条源文回退、站点通用字段边界或MF刷新/Node重启规则。不引入Agent、WebSocket推送、配置审批或MF兼容版本平台。

## Decisions

### 1. 每个资源独立修订

| 资源 | 读模型 | 写入前置条件 |
| --- | --- | --- |
| 词条 | entryId + rowRevision；命名空间摘要contentRevision | 更新/删除需expectedRevision；新建依靠唯一namespace/key |
| 站点main | 管理接口`{config, revision}` | `PUT {config, expectedRevision, confirmation?}` |
| MF模块 | 模块rowRevision | 更新/删除expectedRevision |
| MF应用映射 | 应用rowRevision，config为业务映射 | 保存expectedRevision；不存在时明确期望0 |

使用显式整数CAS检查affected并递增；后台409保留输入，只允许明确加载最新状态。site public API/SiteSDK仍是原ResolvedSiteConfig，不把管理包装或修订泄漏进公开配置。MF控制修订是防旧编辑覆盖，不是运行模块语义版本。

MF key可删除后重建，内部`op_sys_federation_revision(kind,key,last_revision)`保留每个key的最后修订。新建/更新与资源同事务推进，删除保留修订；迁移只初始化现有条目的当前修订，不改业务字段。新建应用仍明确提交expectedRevision=0，但重建后的rowRevision不回退为1，旧页面不能更新或删除新的同名条目。这不是语义版本或运行历史。

词条采用内部`op_i18n_namespace_state(namespace主键, contentRevision int)`，每次实际变更词条的短事务条件推进命名空间revision，再校验/写入各entry。普通编辑以entryId及entry revision判断冲突；translation工具同时绑定所读entryId，防止同名键删除重建后的ABA写入。普通编辑以entry revision判断冲突，其他键变化不使同键以外的编辑无故失败。import则比较整个namespace revision。该元信息保留以防删除/重建后旧预览再次有效；列表和公开未知namespace仍按是否有词条判定，不因元信息行存在而改变404语义。迁移为已有namespace建立元信息，明确是当前模型的元数据初始化，不建立旧名称/配置兼容分支。

### 2. 导入先预览，再精确确认

- 新增受保护`POST /api/i18n/import/preview`，输入原导出JSON与mode，按现有1MB/5000键限制规范化。返回namespace、expectedNamespaceRevision、规范化输入digest、包含基线/差异的previewDigest、逐键逐语言差异、created/updated/skipped统计与服务端签发的previewToken。
- `POST /api/i18n/import`提交同一规范化输入、mode、expectedNamespaceRevision、previewDigest和previewToken。先校验令牌的用途/主体/签名/期限，再在短事务内CAS后重新计算差异与digest，基线或候选不一致409，整批不写；不能相信浏览器传入的计数或“确认=true”。
- previewToken绑定`aud=i18n-import-preview`、actorId、完整规范化输入digest、mode、namespace、base revision及15分钟期限。复用现有稳定MOSAIC_PREVIEW_SECRET，按aud独立验证并使用定长安全比较；不复用文章凭据、不新增强制部署变量或任意JSON任务表。digest本身不是授权，缺少服务端凭据不能直接提交；当前权限与全部字段仍重新验证，令牌不记录到日志。
- merge仍只补空值；replace只替换文件所列键的完整译文/备注，未列键保留。预览明确显示replace将清除的语言，避免误解为只补指定语言。
- 页面未编辑输入时可重试；改JSON/mode、或服务器namespace修订改变后必须重新预览。新增键/删除后重建也改变namespace修订，不能绕过旧预览。

### 3. 语言变更影响确认

新增只读站点影响预览：比较当前配置与候选enabled/default languages，查询各被停用语言的已发布文章数、受影响URL/文案类别，返回基线revision及候选digest。确认凭据采用独立`site-language-impact`用途，绑定actor、基线、候选/影响digest与期限；写入重算同一候选与修订，发布数量若期间变化而改变确认内容则拒绝并要求重新查看。它不撤下/删除文章、不改词条源语言、不让旧URL回退到错误语言。无影响的普通品牌/SEO编辑不强制增加一步。

### 4. SDK新鲜度

保留I18nSDK.load/t/clearCache与默认TTL60秒；新增`refresh(namespace, locale)`显式跳过该key缓存及旧在途复用，新的请求结果不被旧响应污染。刷新失败抛出明确错误，不把失败缓存为空成功。SSR继续TTL0，请求内memo不当成跨请求缓存。后台导入/编辑成功以实际公开读取预览核对，但不承诺所有已打开外部应用立即更新。文档同时展示SSR、CSR缓存和显式刷新。

### 5. 事务和调用收敛

词条HTTP保留原始JSON字典，由业务服务严格校验字段和控制值，不用类实例转换改写合法字典键。词条单键更新、translation写入、导入、删除全部走同一namespace协调。站点继续参加媒体引用事务；MF继续原子校验整个映射及引用删除。新CAS只保护各自资源，不复用全局storage配置revision。

本轮涉及的SQLite写路径必须使用连接级调度，迁移现有StorageTransactions与FederationService各自的队列入口以避免同Connection重入；共享调度只处理驱动能力，不创建统一业务配置引擎。MySQL保持短DB事务和CAS，处理死锁/忙碌的有界重试不得把过期用户revision刷新为最新。操作日志只记录安全差异/标识，不记录Auth或Storage秘密。

Core/Admin DTO、BFF嵌套白名单、旧后台、部署组合引导、脚本、i18n.agent-tools及测试一并同步。缺前置值直接400，不为旧调用自动读取最新revision代填。

## Risks / Trade-offs

- 整namespace确认会拒绝预览后任何实际变更，换取导入可预知；单键日常编辑仍按entry独立并发。
- SiteConfig管理响应变化不应误改公开SDK；API/SDK契约回归必须分端检查。
- 站点影响计数是操作确认，不是定时发布、跨实例回滚或所有外部URL索引证明。
- SQLite共享句柄调度需要盘点相关事务调用；未覆盖的其他模块不能被宣称已全库并发闭环。实际性能优化另以测量决定。
