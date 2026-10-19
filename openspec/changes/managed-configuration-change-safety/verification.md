# 配置变更安全实施证据

日期：2026-10-19。开始基准：d5a74cc。只使用独立临时数据，不连接体验库/媒体/会话；任务未勾选项不视为完成。

## 1. 修改运行时代码前的实际复现

`managed-configuration.sqlite.spec.ts`临时基线7项通过，真实Better SQLite和现有全部迁移，直接调用实际业务服务（不是HTTP/权限完整验收）：

- 同词条两个整份translations保存，旧对象丢失另一操作者的新语言值。
- create带其他词条id，实际改写该行namespace/key，旧namespace中的键消失。
- namespace变化后，不提供任何签发预览即可replace导入，把新值覆盖成旧导出内容。
- 旧SEO整份表单覆盖另一操作者刚保存的站点品牌。
- 旧MF模块覆盖另一操作者的名称；旧应用配置回退刚选择的新Shell。
- 暂停真实Site事务的本地校验并使其失败，期间未协调的词条create返回成功；Site回滚后，该词条实际没有落库。此项说明仅协调显式事务不足以覆盖原词条单句save；本变更必须把全部词条写方纳入共享调度。

临时基线将在安全协议实施后替换为拒绝/保留结果的回归；不会保留期待不安全行为的最终测试。SQLite内存库自动关闭，无体验数据转换。

## 2. 调用方与边界盘点

- Core：I18nController/service/agent-tools（单语补缺）、SiteController/service、FederationController/service/DeploymentCompositionService；public I18n和Site投影保持原形状。非测试I18n数据写方检索仅在本模块与历史迁移，未发现其他运行时原始表写方。
- Admin/BFF：core/server-api/service-management、I18nManager、Site表单、MF管理和页面初始读模型。需处理DELETE body与import/preview的独立1MB边界，不能沿用发布旧分支的body丢失问题。
- 保留旧后台：i18nApi、pages/i18n；没有发现旧后台当前Site/MF控制接口消费者。AI翻译仍不实施，已声明的translation工具同步revision。
- 真实安装/开发夹具：production-install及storage/content/foundation系列、reference-site-fixture、notes-fixture、Shell/Notes/Site验收、SDK的控制面mock；部署组合只初始化缺失记录，不能覆盖管理员选择。
- SQLite显式事务协调已由前一变更交付；本项复用同Connection调度，迁移词条所有单句写方并回归真正跨域回滚。保持媒体StorageTransactions gate、MySQL原生事务，不宣称所有任意直接SQL均已保护。

已读取仓库锁定Next版本随包Route Handlers及Forms指南；沿用现有同源BFF和shadcn界面，不切换应用框架或建立通用配置中心。

## 3. 词条控制协议的当前验证

- 全部词条写方已通过namespace CAS与共享连接调度；普通编辑比较自己的entryId/rowRevision，其他键可独立保存。无实际内容变化不推进row/content revision，删除后状态行保留且空namespace公开仍404。create只接受已知输入，拒绝注入id/rowRevision；update/remove/translation缺修订拒绝。
- preview/commit复用纯差异计算，模式/输入/基线/差异和actor均绑定15分钟HMAC；使用既有MOSAIC_PREVIEW_SECRET及独立aud，不存确认任务表/正文或记录令牌。replace明确列出清除语言/备注，merge保持只补缺。输入1MiB/5000键、预览差异2MiB有界，不能以客户端计数代替实际计算。
- 真实SQLite服务10项初步通过，后补translation删除重建回归曾实际失败：同名键rowRevision重置为1会接受旧翻译。工具现在必须提交entryId和预期修订，listMissing/Agent描述/BFF同步，旧标识不再命中重建的新行；不自动代填新标识。
- `node scripts/configuration-database-acceptance.mjs`最新16项通过（SQLite独立handle/MySQL8.4独立pool各8）：迁移保留数据/唯一性、同键只一方提交、不同键并发、两导入只提交完整一批、删除重建、后部SQL故障回滚前部及namespace修订、精确键名、翻译旧标识。MySQL/卷均由脚本清理，不连接已有服务。
- MySQL最初13项通过、大小写用例失败：默认排序规则将Title/title当成同一键，preview误报可创建；新迁移仅将key比较改为utf8mb4_bin，未转换名称/译文，复验一致。
- 真实Core/AppModule HTTP最初3项通过；后补合法constructor字典键用例实际500，根因是class-transformer推断任意JSON键为构造器。I18n请求改为原始字典接口，所有字段仍由服务先严格校验。最新5项HTTP通过，涵盖权限/主体拒绝、缺修订/注入、陈旧整批、语言清除、constructor回导及翻译删除重建。该夹具显式监听自己的127.0.0.1临时端口。
- 当前Admin52项通过，新增BFF保护测试：旧基线不取最新值、DELETE body不丢失、确认字段/原字典键、超过256KiB的允许输入及UTF-8边界、409及读写/Origin控制。Core/Admin/Site类型检查通过。
- SDK29项通过（含新增指定scope刷新、晚响应隔离、失败重试及字典原型名回退）；MF生产者和C端CSR示例已接refresh，尚待真实SSR/CSR及整个B的镜像验收。

后台已接两步差异确认、分页面板、冲突比较/明确加载及异步范围取消；这些UI尚未实际验收，不以类型和API测试替代。站点和MF目前只有修订列，管理CAS与影响确认尚未实施，tasks保持未勾。

## 4. 词条UI/SDK独立生产源码验收

`storage-acceptance.mjs --configuration --production`通过31组（`mosaic-storage-ui-FjxYwW/configuration-checks.json`）：临时Core/AppModule/SQLite/Local，生产构建的Admin和实际Portal/Site及所选双端MF，不加载任何.env文件。含原词条CRUD/语言/备注/缺失/导入导出/断网/TTL/SSR原始HTML/CSR语言晚响应，新增双操作者旧词条409/比较/明确采用、replace清除语言预览、namespace变化整批拒绝、同输入重新预览、实际MF refresh、跨主体凭据403、提交响应丢失后重新预览No-op、后部非法无部分插入、constructor真实回导、权限撤回及360px/明暗/中文/键盘。

已人工看截图，发现手机Dialog内容横向被裁切，根因为共享Dialog隐式grid列受表格最小内容撑开；改为明确单列minmax(0,1fr)。词条比较视图现在临时隐藏编辑字段，保留本地数据并完整展示比较，避免比较内容落在长表单底部。新增modal内部scrollWidth校验，正在复验，不能仅用整体页面宽度通过代替弹窗内容可用。当前Scope只验词条；站点/MF控制及最终镜像仍待完成。

共享Dialog网格修复后，词条范围31组全部重新通过（`mosaic-storage-ui-MT5V0X`），包含新增modal内部无横向溢出与Escape焦点恢复。已人工复看[完整词条比较](evidence/word-comparison.png)、[导入预览](evidence/import-preview.png)和[手机中文暗色](evidence/import-mobile-zh.png)：说明文字/输入不再裁切，差异表在自己的容器内滚动。命名空间/其他语言缓存由SDK29项和实际MF/SSR/CSR刷新联合证明；12段文档示例编译通过。至此词条子模块UI与消费验收完成，整个B仍未闭环。后续处理站点、MF和最终生产组合。
