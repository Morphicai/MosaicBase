# 文章编辑与发布安全实施证据

日期：2026-10-19。开始基准：de78f9d加已准备方案；进度以tasks为准。仅隔离数据，不执行体验库迁移/清理。

## 1. 原问题复现

修改业务代码前运行`content-publication.sqlite-integration.spec.ts`，真实临时Core/AppModule、SQLite、Local及HTTP。7项通过，其中两个临时基线用例观测到：

- 编辑会话A保存v2，B保存v3，A不带版本提交publish，公开接口实际返回B v3；A在v2之后签发的articleId-only预览同样变为B v3。
- 对同一未发布versionId执行PATCH成功；之后读取同versionId，正文已经被替换。

这两项基线用例已改成拒绝/固定快照的回归，不保留期待不安全行为的最终测试。该基线使用同一个有效管理员的两次编辑会话，不替代后续真实双用户/权限和独立DB连接竞争验收。测试生成的DB、媒体和随机秘密在finally清理。

## 2. 调用方范围

Core：ArticleController的创建/保存/发布/撤下/删除/恢复/计划；ArticleVersionController的创建/原地改动/切换/恢复/删除/批量清理；公开预览及OperationLog读取。现有计划模块未发现独立调用ArticleService.publish的运行调度，保留现有计划API而不新增定时发布工作流。

Admin：lib/contracts/core/server-api、ArticleEditorForm、文章与译文页；预览BFF与Portal读取。旧后台：services/ArticleService、VersionService、apis/article/version及文章/版本组件。脚本：后台content/storage验收、production-install、mosaic-blog及其他通过共享fixture写文章的验收；Core文章/版本/媒体引用测试与旧HTTP夹具。权限端点快照/接口说明同步处理。

盘点本身不作为迁移证据；最终交付以第8节为准。

## 3. 首轮新增验证

- Core相关五套27项通过：命令/HTTP发布/多语言HTTP/媒体引用/版本读取（临时SQLite）。
- `node scripts/content-database-acceptance.mjs`通过8项：SQLite独立handle和MySQL8.4独立pool各4项。覆盖迁移、回执唯一和至少24小时期限、无正文存储、同修订竞争仅一方提交、并发重复创建回读、跨主体不冒认、媒体引用失败回滚修订/回执、陈旧发布状态写入拒绝。MySQL容器和匿名卷已自动移除。
- 独立SQLite重试复现了立即重试耗尽`STORAGE_BUSY`，加入短退避后竞争/重复创建通过。显式运行事务按Connection共享调度，替换了词条导入、MF、用户/角色、文档、联系表单及Auth相关事务入口；MySQL仍使用原生事务。Setup为安装前唯一生命周期事务，已有初始化守卫；迁移只在启动时执行。本项不宣称所有任意独立单句写入或多副本整版已验证。

这是首轮检查点；后续完整结果见第5、7、8节。

## 4. 调用方和回归范围

写入口已收敛到ArticleService命令：文章创建/保存/发布/撤下/软硬删除/恢复/计划、历史复制恢复/清理；ArticleVersionService只读。旧版本创建/PATCH/set-current及DELETE schedule已移除，未保留兼容别名。Admin/BFF明确提交命令/基线/版本；旧后台表单和列表使用所读基线，历史发布先复制并使用确认版本，删除无消费者的旧hook/API包装；Core旧HTTP夹具、博客脚本和生产安装脚本同步新协议。SDK公开文章读取不变，参考站点410预览改为重新生成提示。

同Connection显式事务清单来自源码`transaction/startTransaction`检索，运行时写方已改为连接级调度；Setup安装事务和启动迁移保持各自已有生命周期。后续独立SQL写方不能据此宣称自动获得CAS或跨业务隔离。

- Core全量：137套通过，995项通过、5项跳过；使用Jest源码与隔离数据。随后删除未使用注入并同步构造方，文章/版本/媒体相关12套再次通过66项、MySQL未提供时4项跳过。
- Admin：46项通过，包含新增严格控制字段、原基线转发/不读新基线、409安全投影、不完整创建确认、预览归属和权限测试。测试发现并修复BFF忽略发布/撤下body的旧分支。
- Site：22套221项通过；Admin/Site类型检查、Core构建、`check:admin-ui`及`check:docs`通过（后续变更仍需最终复验）。
- 旧后台6个修改JS/JSX文件用TypeScript JSX解析器检查，无语法错误；未从实际源码目录启动或构建，以免自动加载体验环境。
- `perm:snapshot --check`仍受已有多Controller文件扫描缺陷阻塞：`GET /internal/shell/:appId/bootstrap`和`GET /public/site`被扫描成重名。未伪称通过；仅按实际删除的四个内容端点定向更新现有基线，未重写其他角色授权事实。实际只读账号写入403和跨主体命令检查由隔离Core HTTP测试覆盖。

生产源码浏览器已完成比较界面DOM/截图探索，发现在无DialogTrigger情况下Escape焦点不能返回比较按钮，已增加明确焦点恢复；完整浏览器结果见第7、8节。所有临时数据库/媒体/账号均由夹具生成，体验库未接触。

## 5. 独立连接媒体与生产源码浏览器

`node scripts/content-database-acceptance.mjs`扩展后10项全部通过：SQLite独立handle/MySQL8.4独立pool各5项。新增真实Local上传、另一连接删除被文章引用时拒绝、指定版本发布及跨连接图片字节一致；删除受理后暂停真实Local删除I/O，另一连接添加引用被拒绝，修订不变，公开内容保持原快照，最终删除对象不可再读。临时MySQL及卷自动删除。新增夹具的Local需显式配置，且macOS临时路径使用realpath以遵守平台既有根目录约束，不放宽运行时存储校验。

`node packages/mosaic-admin/scripts/storage-acceptance.mjs --content --production`通过11组真实浏览器检查。独立临时Core/AppModule/SQLite/Local、生产构建的Admin、默认Portal和Mosaic Site及双端MF；只复制源文件，不包含任何`.env*`。使用真实超管和普通内容编辑账号、独立浏览器上下文。结果覆盖：交错保存/陈旧发布409、原公开字节保持、A预览不随B改变、noindex/no-store/no-opener、比较两份输入/Escape焦点恢复、不采用服务器时不更新基线、明确采用后精确发布、已提交保存/创建响应被丢弃后原命令重试且无多余快照、原预览目标清理后Core410/站点重新生成提示、权限撤回后写入403、中文输入/控件、360px/明暗主题截图。产物位于本次临时`mosaic-storage-ui-McO1FD`，已人工查看桌面比较和手机暗色截图；夹具进程与stage目录均自动清理。未以此代替容器验收。

补回计划时间的文章操作记录：成功记录与状态/回执在同一事务，重复命令不新增记录；失败记录在命令事务结束后单独写入。相关命令/HTTP两套17项通过；controller失败日志补充后的结果见第7、8节。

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

计划草稿硬删除的回归先实际失败（SQLite外键约束），修复后命令套件9项通过；最新双数据库套件12项通过（每种6项），同时核对计划记录清理、历史快照清理及独立原创建回执的available:false。早先未包含该修复的镜像仅完成构建，未作为最终验收结果；对应后续候选见第8节。

## 7. 译文创建命令收敛

现有无Redis候选（基准263f099，生产验收脚本a20ada1）已通过29组，包括Setup/计算挑战、Local+当前RustFS/两连接三桶、公开/私有字节、媒体引用删除拒绝、陈旧发布/原命令回读、预览语言/固定快照、容器替换后的修订/回执/图片与MF选择。产物：`mosaic-container-xMgyJJ/install-5cNhYT/verification.json`。这不代替下述译文补充后的最终候选复验。

补测译文slug冲突后重试：旧BFF实际先用原slug、再以同commandId改用语言后缀；提交成功后再次执行原请求得到409。新增BFF失败用例实际复现（6项通过、该项失败），随后将复制/slug选择收敛为Core单个`POST /article/:id/translations`命令。其指纹绑定源文章、源版本及目标语言，回执先于源读取；BFF只转发原意图，删除两次创建的业务重试。源或占位文章后来被删、目标被删、源版本归属/语言非法均有实际DB测试，不增兼容分支。

当前补充验证：Core内容相关12套72项通过（当时MySQL未配置的6项跳过）；最新双数据库14项通过（每种7项，含并发译文与源删除回读）；Admin47项通过；Core构建/类型及Admin类型通过。新增Core HTTP合跑曾在夹具账号准备阶段收到一次426，未定位为业务代码错误；同HTTP单跑9项及随后12套相关合跑均通过，保留该事实。该检查点的后续浏览器和镜像结果见下文及第8节。

译文补充后的独立生产源码浏览器最终通过13组（`mosaic-storage-ui-CZi1Xs`）：包含成功响应丢失/slug占位删除后同命令回读，以及目标已删除时留在原文编辑页明确提示不可读、不跳转404或重建；中英/主题/360px/键盘/权限/固定预览/原创建与保存重试均重新通过。第一次新增浏览器用例误把带`?translation=created`的导航按完整URL比较，已按实际pathname修正测试，不修改产品导航。Admin47项及类型、内容14项独立DB验证均通过。至此冻结本变更应用代码，镜像结果见第8节。

## 8. 最终交付与限制

最终应用代码基准`267cb7e`，无工作区补丁；`node scripts/build-cms-images.mjs --with-storage`构建`mosaic-acceptance-0f591efb`三应用镜像及RustFS。`node scripts/production-install-acceptance.mjs <build-state.json>`真实通过30组，正常退出且自动清理本次Compose/卷/浏览器。证据：`mosaic-container-IWj8PC/install-SOjpq0/verification.json`，包含基准、零patch、验收脚本SHA和Linux/arm64平台。

范围包括默认三服务/无Redis、生产非root和无本地环境数据、全新卷迁移/Setup/计算挑战、Local及两RustFS连接三桶/缩略图/私有保护/引用删除拒绝、实际公开SDK/SSR、固定版本/语言预览、旧修订发布400/409、原创建/保存确认回读、译文选定源快照/一次slug选择/重复命令不发布，以及保留SQLite/媒体/身份卷替换容器后的修订/回执/预览/图片/配置保留。

最终检查：

| 验证 | 结果与边界 |
| --- | --- |
| 当前内容/版本/媒体相关源码 | 12套73项通过、7项MySQL条件跳过；这些独立DB情形另通过下面的真实MySQL运行 |
| SQLite独立handle + MySQL8.4独立pool | 14项通过，每种7项；临时库/卷自动移除 |
| 共享事务入口变更的Core全量回归 | 先前137套995项通过、5项跳过；随后内容扩展以本表相关回归和生产组合为准，不冒称最终整版CI全部通过 |
| 当前Admin/BFF | 47项通过，类型通过；原命令/权限/快照归属及失联重试由真实浏览器补充 |
| Site/文档/SDK | 22套221项通过，类型通过；12段文档示例仅编译，运行消费由浏览器/容器的实际SDK及MF覆盖 |
| 独立生产源码浏览器 | 13组通过，中英、明暗、360px、键盘、双用户及创建/保存/译文丢失响应、删除后重试 |
| 当前生产镜像 | 30组通过，Linux arm64、SQLite、无Redis、Local/当前RustFS、全新Setup和保留卷替换 |
| 静态检查 | Core构建/类型、Admin/Site类型、check:admin-ui、check:packages、check:perm-codes、check:perm-sync、check:docs、OpenSpec严格校验及diff检查通过；归档后再核对文档/Spec链接 |

已移除四个旧内容旁路，并定向同步新增译文命令端点。权限快照全量扫描仍有第4节记录的既有多Controller重名缺陷，未当作通过；真实权限与目录对账均通过。旧后台仅迁移安全协议并检查修改文件语法，不宣称完整旧UI重新验收。没有执行体验库迁移、访问体验会话、推送或公网部署。四家云账号、Zeabur公网、额外CPU/完整MySQL部署、多副本、定时发布工作流、完整历史管理界面及B/C/D/E变更均不由本项完成替代。
