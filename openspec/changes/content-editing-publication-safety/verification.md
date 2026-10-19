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
