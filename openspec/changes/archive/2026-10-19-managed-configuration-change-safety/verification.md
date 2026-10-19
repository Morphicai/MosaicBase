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


## 2026-10-19 站点与MF当前实现及正在验收的范围

当前实现已替代上文“站点/MF仅有修订列”的开发中状态，但整个B尚未闭环，tasks保持实际完成情况。

- Site管理GET返回`{config,revision}`；PUT必须携带`config/expectedRevision`，语言影响预览使用独立签名用途、主体、候选及影响绑定，15分钟有效。Core/后台BFF/表单和仓库脚本已同步；公开SiteSDK不含控制包装。停用语言保留文章/词条，明确移除站点文案，表单尚未保存的关闭再开启保留本地输入。
- Site当前短事务仍走StorageTransactions媒体gate。独立MySQL首次并发创建gate曾复现`EntityNotFoundError(StoragePolicy main)`：INSERT IGNORE等待另一个连接提交后，repeatable-read普通查询仍看不到该行。插入后改为MySQL当前锁定读取，复验两类数据库的首次创建与旧配置竞争通过。
- MF更新及两类删除带各自expectedRevision，新增真实应用删除端点，BFF不再丢DELETE body；保持引用、target、owner、服务grant及原有刷新/重启规则。模块/应用key重建的回归曾失败（修订重置为1），新增内部key修订元信息，保留删除后的最后修订；只初始化现有当前模型元数据，不做旧名字转换、版本兼容或全局配置中心。
- 两类独立连接DB最新26项通过：词条、Site创建/修改竞争、语言影响发布变化、MF创建/修改/删除竞争、key重建、迁移保留和后部SQL故障回滚。数据只在自建临时库及MySQL8.4容器，未接触体验库。站点HTTP/服务和MF服务17项通过；一次HTTP套件曾报ECONNRESET，定向复跑通过，不以该失败运行充当通过证据。
- Admin53项、类型、权限目录/权限同步、SDK使用、包名、设计规范检查及12段文档示例编译通过。`perm:snapshot --check`仍被已有多Controller扫描误判挡住：GET /internal/shell/:appId/bootstrap及GET /public/site各撞名两次；没有称全量CI已通过。
- 生产源码浏览器的词条31组再次通过；站点基本读写、真实媒体/SDK/Portal、语言与Core重启持久化已通过。验收中修正旧fixture把private媒体的空公开url当作可用私有图片地址的问题，改用真实fileKey构造需要被拒绝的平台URL；也修正跨套件继承暗色后又盲切主题的测试假设。当前继续跑站点/MF双操作者、语言影响变化及窄屏/权限流程。最终当前镜像和保留卷检查仍未执行，不以旧A镜像代替。


当前源码服务验收补充：Core全量141套通过、1套条件跳过，1040项通过/21项条件跳过（MySQL专项由独立26项真实容器验证覆盖适用配置范围，不将条件跳过计为通过）。生产源码`--site-mf --production`31组通过，产物`mosaic-storage-ui-3vIs6p`。已看站点比较、360px语言影响暗色、MF比较及中文手机页，进一步扩大MF比较弹窗、对齐站点修订说明，并把MF成功通知改为随当前语言重新解析；最后联合回归及当前生产镜像仍待执行。


冻结实现`3493797`：完整`--configuration --production`联合62组通过（`mosaic-storage-ui-ae7oWS/configuration-checks.json`），含最新MF弹窗实际宽度检查、全部词条与站点流程、两人配置冲突、语言影响期间发布、MF编辑与两类删除、引用保护、公开投影及只读拒绝。已复看[站点比较](evidence/site-conflict-comparison.png)、[语言影响暗色手机页](evidence/site-language-impact-dark.png)、[MF比较](evidence/mf-module-comparison.png)和[中文MF手机页](evidence/mf-management-mobile-zh.png)。对比弹窗从实际width属性修正到48rem（只改max-width不足以覆盖基础32rem宽度），中文成功提示随语言切换，表格保持各自横向滚动。至此1–3及4.1完成；当前同版生产镜像及保留卷仍待最终验收。


## 最终交付与限制

- 冻结运行源码`3493797`，当前正式Dockerfile重新构建，无代码patch；镜像`mosaic-acceptance-413dea25`，Linux arm64、SQLite、默认无Redis。默认Compose只有Core/Portal/Admin，验收按需增加RustFS。实际镜像ID、脚本摘要、32组检查和本地双HTTPS范围见[生产证据](evidence/production-verification.json)。
- 32组真实容器检查通过：空卷Setup、自选随机身份、实际计算挑战、Local/RustFS两连接三桶及私有原图/缩略图/引用保护；站点/词条/MF旧修订拒绝、导入及语言签名确认、管理员改选的真实MF映射；保留卷替换全部容器后，修订/namespace值/删除key身份元信息/签名确认和内容回执/固定预览仍有效，旧修订仍不能写入。测试容器、卷和网络由脚本清理。
- 续跑时临时目录已被外部清理、Docker引擎未运行，故未采用中断运行作为通过证据；恢复引擎后，仅清理对应旧验收project的5容器/5卷/1网络，重新按冻结源码构建并完整验收。新的必要报告已复制到本变更，不依赖临时路径长期存在。
- 当前产品源码联合浏览器62组、独立SQLite/MySQL配置26项、Core全量1040项通过/21项条件跳过、Admin53项、SDK29项、类型/构建及12段文档示例编译通过。各自证明其所列范围，不以条件跳过冒称全数据库/全平台通过。
- 权限码/权限目录同步、SDK使用、包名、后台控件和文档/规范检查已执行。`perm:snapshot --check`仍有既存多Controller扫描撞名，保留到开源准备CI清单，不称所有CI已绿。
- 未执行体验库迁移，未访问其媒体/账号/凭据；所有数据、身份、证书、桶和存储密钥均为验收自建。四家云账号、真实公网/Zeabur、其他CPU、多Core副本及完整备份恢复不在本次已验范围；T17、管理员sid/限时恢复、按应用运维与工作台按后续Spec继续。

全部12项完成，主规范已同步并归档；运行源码仍为上述冻结提交，后续改进不回写本验收范围。
