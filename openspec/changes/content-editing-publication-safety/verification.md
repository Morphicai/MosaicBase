# 文章编辑与发布安全实施证据

日期：2026-10-19。开始基准：de78f9d加已准备方案；进度以tasks为准。仅隔离数据，不执行体验库迁移/清理。

## 1. 原问题复现

修改业务代码前运行`content-publication.sqlite-integration.spec.ts`，真实临时Core/AppModule、SQLite、Local及HTTP。7项通过，其中两个临时基线用例观测到：

- 编辑会话A保存v2，B保存v3，A不带版本提交publish，公开接口实际返回B v3；A在v2之后签发的articleId-only预览同样变为B v3。
- 对同一未发布versionId执行PATCH成功；之后读取同versionId，正文已经被替换。

这两项基线用例将在新协议中改成拒绝/固定快照的回归，不保留期待不安全行为的最终测试。该基线使用同一个有效管理员的两次编辑会话，不替代后续真实双用户/权限和独立DB连接竞争验收。测试生成的DB、媒体和随机秘密在finally清理。

## 2. 调用方范围

Core：ArticleController的创建/保存/发布/撤下/删除/恢复/计划；ArticleVersionController的创建/原地改动/切换/恢复/删除/批量清理；公开预览及OperationLog读取。现有计划模块未发现独立调用ArticleService.publish的运行调度，保留现有计划API而不新增定时发布工作流。

Admin：lib/contracts/core/server-api、ArticleEditorForm、文章与译文页；预览BFF与Portal读取。旧后台：services/ArticleService、VersionService、apis/article/version及文章/版本组件。脚本：后台content/storage验收、production-install、mosaic-blog及其他通过共享fixture写文章的验收；Core文章/版本/媒体引用测试与旧HTTP夹具。权限端点快照/接口说明同步处理。

仍需逐项按新协议修改并回归，不能以盘点结果表示已完成调用方迁移。

## 3. 当前新增验证

- Core相关五套27项通过：命令/HTTP发布/多语言HTTP/媒体引用/版本读取（临时SQLite）。
- `node scripts/content-database-acceptance.mjs`通过8项：SQLite独立handle和MySQL8.4独立pool各4项。覆盖迁移、回执唯一和至少24小时期限、无正文存储、同修订竞争仅一方提交、并发重复创建回读、跨主体不冒认、媒体引用失败回滚修订/回执、陈旧发布状态写入拒绝。MySQL容器和匿名卷已自动移除。
- 独立SQLite重试复现了立即重试耗尽`STORAGE_BUSY`，加入短退避后竞争/重复创建通过。显式运行事务按Connection共享调度，替换了词条导入、MF、用户/角色、文档、联系表单及Auth相关事务入口；MySQL仍使用原生事务。Setup为安装前唯一生命周期事务，已有初始化守卫；迁移只在启动时执行。本项不宣称所有任意独立单句写入或多副本整版已验证。

浏览器、生产镜像、全部调用方与整体回归尚在进行；tasks未勾项仍需实际完成。

## 4. 调用方和回归范围

写入口已收敛到ArticleService命令：文章创建/保存/发布/撤下/软硬删除/恢复/计划、历史复制恢复/清理；ArticleVersionService只读。旧版本创建/PATCH/set-current及DELETE schedule已移除，未保留兼容别名。Admin/BFF明确提交命令/基线/版本；旧后台表单和列表使用所读基线，历史发布先复制并使用确认版本，删除无消费者的旧hook/API包装；Core旧HTTP夹具、博客脚本和生产安装脚本同步新协议。SDK公开文章读取不变，参考站点410预览改为重新生成提示。

同Connection显式事务清单来自源码`transaction/startTransaction`检索，运行时写方已改为连接级调度；Setup安装事务和启动迁移保持各自已有生命周期。后续独立SQL写方不能据此宣称自动获得CAS或跨业务隔离。

- Core全量：137套通过，995项通过、5项跳过；使用Jest源码与隔离数据。随后删除未使用注入并同步构造方，文章/版本/媒体相关12套再次通过66项、MySQL未提供时4项跳过。
- Admin：46项通过，包含新增严格控制字段、原基线转发/不读新基线、409安全投影、不完整创建确认、预览归属和权限测试。测试发现并修复BFF忽略发布/撤下body的旧分支。
- Site：22套221项通过；Admin/Site类型检查、Core构建、`check:admin-ui`及`check:docs`通过（后续变更仍需最终复验）。
- 旧后台6个修改JS/JSX文件用TypeScript JSX解析器检查，无语法错误；未从实际源码目录启动或构建，以免自动加载体验环境。
- `perm:snapshot --check`仍受已有多Controller文件扫描缺陷阻塞：`GET /internal/shell/:appId/bootstrap`和`GET /public/site`被扫描成重名。未伪称通过；仅按实际删除的四个内容端点定向更新现有基线，未重写其他角色授权事实。实际只读账号写入403和跨主体命令检查由隔离Core HTTP测试覆盖。

生产源码浏览器已完成比较界面DOM/截图探索，发现在无DialogTrigger情况下Escape焦点不能返回比较按钮，已增加明确焦点恢复；完整浏览器验收仍在运行。所有临时数据库/媒体/账号均由夹具生成，体验库未接触。

## 5. 独立连接媒体与生产源码浏览器

`node scripts/content-database-acceptance.mjs`扩展后10项全部通过：SQLite独立handle/MySQL8.4独立pool各5项。新增真实Local上传、另一连接删除被文章引用时拒绝、指定版本发布及跨连接图片字节一致；删除受理后暂停真实Local删除I/O，另一连接添加引用被拒绝，修订不变，公开内容保持原快照，最终删除对象不可再读。临时MySQL及卷自动删除。新增夹具的Local需显式配置，且macOS临时路径使用realpath以遵守平台既有根目录约束，不放宽运行时存储校验。

`node packages/mosaic-admin/scripts/storage-acceptance.mjs --content --production`通过11组真实浏览器检查。独立临时Core/AppModule/SQLite/Local、生产构建的Admin、默认Portal和Mosaic Site及双端MF；只复制源文件，不包含任何`.env*`。使用真实超管和普通内容编辑账号、独立浏览器上下文。结果覆盖：交错保存/陈旧发布409、原公开字节保持、A预览不随B改变、noindex/no-store/no-opener、比较两份输入/Escape焦点恢复、不采用服务器时不更新基线、明确采用后精确发布、已提交保存/创建响应被丢弃后原命令重试且无多余快照、原预览目标清理后Core410/站点重新生成提示、权限撤回后写入403、中文输入/控件、360px/明暗主题截图。产物位于本次临时`mosaic-storage-ui-McO1FD`，已人工查看桌面比较和手机暗色截图；夹具进程与stage目录均自动清理。未以此代替容器验收。

补回计划时间的文章操作记录：成功记录与状态/回执在同一事务，重复命令不新增记录；失败记录在命令事务结束后单独写入。相关命令/HTTP两套17项通过；controller失败日志补充后仍需最终构建/受影响回归。

## 6. 调试复盘与落点

| 症状/已尝试的方向 | 真实原因 | 已落地的处理 | 知识归属 |
| --- | --- | --- | --- |
| 单句柄CAS通过，独立SQLite连接的重复创建出现STORAGE_BUSY | 立即重试可能在另一连接提交前耗尽次数；模块自己的队列也不能协调共享句柄 | 连接级显式事务调度、有限退避、独立连接回执/媒体回归 | 共享数据库入口及行为测试；不声称所有SQL写方自动受控 |
| Core命令通过，但BFF发布400；先核对错误投影/控制字段校验 | 原BFF按publish/archive路径跳过请求体读取 | 这两个动作同样读取JSON；HTTP BFF回归断言原基线和版本转发 | BFF和测试；当前协议见CONTENT指南 |
| 弹窗max-width/rows已设，截图仍窄/正文只一行 | 既有Dialog明确width为32rem；Textarea采用field-sizing-content | 比较页明确width、固定正文框高度；桌面/360px截图验收 | 页面局部实现，不改全局组件约定 |
| Escape关闭比较后焦点不回按钮 | 手动控制Dialog缺少DialogTrigger关联 | 明确关闭时焦点恢复，真实键盘回归 | 页面局部实现与浏览器测试 |
| 媒体并发夹具无法上传，显式配置后仍拒绝Local根 | 先前内容事务已创建无默认连接的策略；macOS临时目录经过符号链接 | 夹具显式配置连接并使用realpath；保留运行时保护 | 隔离验收夹具，不放宽生产校验 |
| 补回计划记录后，未发布草稿硬删除FK失败 | 操作记录仍引用文章，历史删除路径未清理子记录 | 先清理该草稿记录/版本再删除文章；原创建回执独立保留 | 内容命令事务、SQLite/MySQL回归 |

以上根因均在本仓库或测试使用方式；没有确认第三方违反契约，不提交外部issue/反馈。通用语法与测试脚本`Response.ok`属性笔误不另沉淀。当前指南只保留可复用契约，调试过程保留在本变更验收记录。

已审核的隔离生产源码截图：[桌面比较](evidence/conflict-desktop.png)、[360px暗色比较](evidence/conflict-mobile-dark.png)。手机版比较区可内部滚动；截图不包含真实账号或会话。

计划草稿硬删除的回归先实际失败（SQLite外键约束），修复后命令套件9项通过；最新双数据库套件12项通过（每种6项），同时核对计划记录清理、历史快照清理及独立原创建回执的available:false。早先未包含该修复的镜像仅完成构建，未作为最终验收结果；最终候选重建中。

## 7. 译文创建命令收敛

现有无Redis候选（基准263f099，生产验收脚本a20ada1）已通过29组，包括Setup/计算挑战、Local+当前RustFS/两连接三桶、公开/私有字节、媒体引用删除拒绝、陈旧发布/原命令回读、预览语言/固定快照、容器替换后的修订/回执/图片与MF选择。产物：`mosaic-container-xMgyJJ/install-5cNhYT/verification.json`。这不代替下述译文补充后的最终候选复验。

补测译文slug冲突后重试：旧BFF实际先用原slug、再以同commandId改用语言后缀；提交成功后再次执行原请求得到409。新增BFF失败用例实际复现（6项通过、该项失败），随后将复制/slug选择收敛为Core单个`POST /article/:id/translations`命令。其指纹绑定源文章、源版本及目标语言，回执先于源读取；BFF只转发原意图，删除两次创建的业务重试。源或占位文章后来被删、目标被删、源版本归属/语言非法均有实际DB测试，不增兼容分支。

当前补充验证：Core内容相关12套72项通过（当时MySQL未配置的6项跳过）；最新双数据库14项通过（每种7项，含并发译文与源删除回读）；Admin47项通过；Core构建/类型及Admin类型通过。新增Core HTTP合跑曾在夹具账号准备阶段收到一次426，未定位为业务代码错误；同HTTP单跑9项及随后12套相关合跑均通过，保留该事实。译文补充的真实浏览器/最终镜像仍在验证，不提前补勾。

译文补充后的独立生产源码浏览器最终通过13组（`mosaic-storage-ui-CZi1Xs`）：包含成功响应丢失/slug占位删除后同命令回读，以及目标已删除时留在原文编辑页明确提示不可读、不跳转404或重建；中英/主题/360px/键盘/权限/固定预览/原创建与保存重试均重新通过。第一次新增浏览器用例误把带`?translation=created`的导航按完整URL比较，已按实际pathname修正测试，不修改产品导航。Admin47项及类型、内容14项独立DB验证均通过。至此冻结本变更应用代码，等待对应镜像最后复验。
