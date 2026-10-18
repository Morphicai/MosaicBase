# T18 实施验收

日期：2026-10-18。实施基准：`f17a161`。本记录只证明列出的已执行范围；未完成任务以[tasks](tasks.md)为准。

## 模型与迁移（P1 / 1.1）

- SQLite：`pnpm --filter @mosaic-base/core exec jest --config jest.unit.config.js --runInBand --testPathPattern=storage-connections.migration`，1个集成用例通过。
- MySQL：`node scripts/storage-schema-mysql-acceptance.mjs`，真实`mysql:8.4`临时容器与新数据库，同一用例通过。完整历史迁移约56秒；测试时限120秒，未跳过历史迁移。
- 验证：现有媒体保持`unbound`且没有猜测owner/连接；迁移可重复执行；连接key/对象digest唯一；active revision跨连接拒绝；文件/连接引用限制删除；中文/百分号/大小写文件键精确回读；owner及操作恢复索引存在。
- 数据影响：仅临时内存SQLite与本次生成的MySQL容器、匿名卷；MySQL容器/卷由脚本finally清理。未访问体验数据库、媒体、账号或真实环境文件。

## 文件目录与明确归属（P1 / 1.2）

- `storage-runtime.spec.ts`：10个用例通过。真实Local文件的原图字节和JPEG缩略图；admin/client同ID和跨realm拒绝；上传幂等；切换默认后读旧图；本地路径/符号链接拒绝；旧夹具中文/百分号键、id和原URL保留；站点引用阻止删除；不同目录同物理键隔离；同一实际对象的双owner、平台键歧义及校验失败均整批拒绝。
- 既有媒体只读盘点和显式apply由独立服务实现，尚未以本项结果代替CLI/HTTP及完整重启验收。
- 辅助回归：platform-client 33个用例通过；S3五种profile的HTTP协议夹具与阿里云双桶单元用例通过。它们不证明真实云账号已验收。
- 当前Core生产构建、Admin类型检查、权限目录对账和文档引用检查已执行通过；最终回归仍需随余下实现重新核对。

## 驱动、真实HTTP与引导/转换（P1 / 1.3–1.4）

- `node scripts/storage-management-acceptance.mjs`：9组通过。真实Core/AppModule/守卫/全部迁移，Local与独立RustFS 1.0.1容器；两个RustFS连接、原图/缩略图独立桶、实际流/签名字节、切换默认后Local/旧桶/新桶均可读。
- HTTP验证私有文件必须有真实管理会话且只能由owner读取；媒体权限不能读取存储配置；管理员凭据不能充当client会话。跨ownerKind/realm的完整字节隔离由上述Local集成用例补充，不将其当作完整C端浏览器验收。
- 两次真实Core关闭/重新初始化保留同一SQLite和对象数据，验证远程默认不被local环境覆盖、主动清空默认后不隐式恢复。公开URL多余provider不参与路由；停用有文件时必须确认影响数，停用后已读过的URL返回503。
- 真实独立CLI进程：inventory无配置修改；显式已知夹具apply校验原对象字节，保持中文/百分号原URL且归属后可读。setup_required只限存储。
- 平台：宿主macOS ARM64运行Core/CLI，RustFS为OrbStack Linux ARM64容器，镜像使用已有`mosaic-base-rustfs:acceptance`（上游1.0.1）；本项不是P5当前候选三应用镜像验收。
- 清理：脚本finally删除本次RustFS容器/独立数据卷、Core临时SQLite/媒体目录及转换manifest目录；未使用体验服务、Redis或云账号。
- 实际启动发现并修正实体文件后缀：生产实体扫描要求`*.entity.ts`，模型现为`storage.entity.ts`。仅显式注册的DB测试不能证明完整AppModule启动；真实HTTP验收已补充这一边界。
- P2部分控制逻辑及P3 journal基础随统一调用切换落地；它们仍按各自任务补充并发、故障、恢复和UI/生产验收，不据此提前勾选整个阶段。

P1本地检查点：`dea66a2`。另已执行文章/站点9项HTTP回归、Admin 34项BFF回归、SDK使用约束与严格变更校验；均通过。未推送。

## 配置控制、实例与多桶（P2 / 2.1–2.5）

- `storage-configuration.spec.ts`：10项通过。根密钥缺失/错误拒绝，秘密只加密保存且普通回读无密文/明文，rootId/相对前缀/endpoint限制；未测试与失败修订不应用；探测清理失败保留精确journal；原子策略冲突与无隐式fallback；draining/disabled/影响确认；真实Local上传中轮换修订；实例退休与取消流释放；删除依赖；健康状态只改变投影、不改策略与state。
- `node scripts/storage-schema-mysql-acceptance.mjs`：重新执行完整MySQL迁移/约束用例，并在两个独立MySQL连接池执行gate竞争。两者通过；并发陈旧编辑仅一个成功，另一个409。SQLite独立handle竞争另由配置套件覆盖。
- `node scripts/storage-management-acceptance.mjs`扩展为11组通过：在真实RustFS不同桶写入**相同physical key、不同图片字节**，明确归属后分别经平台URL读出对应字节；实际双桶probe包含签名GET；管理/只读存储权限、伪造文章/品牌/client用途拒绝；存储操作审计回读无访问密钥、秘密或密文。
- 实际来源：`dea66a2`加P2工作区，Core以Nest生产构建及其后TypeScript增量产物运行；macOS ARM64，RustFS仍为独立Linux ARM64的已有1.0.1验收镜像。候选Docker完整组合留给P5。
- 本阶段仅临时数据库、随机凭据和独立RustFS卷，已由脚本清理；真实云账号、Zeabur、公网和其他CPU/多副本未验证。
- Supabase S3入口与强制path-style按[官方认证文档](https://supabase.com/docs/guides/storage/s3/authentication)核对；[TLS变更公告](https://supabase.com/changelog/cbc-tls-ciphers-deprecated)已阅读，未据此声称云连接已经实测。未接触Supabase项目或执行云端请求。

P2本地检查点：`a1ad74c`。

## 操作恢复与受管引用（P3 / 3.1–3.4）

- 56项受影响回归全部通过：S3真实HTTP协议夹具、Local运行时、配置/实例、故障journal、引用竞争、文章发布/站点HTTP和真实JPEG处理。新增凭据/修订保留用例另已单独通过；文章语言/列表/版本相关30项回归也已通过。
- 操作验证：原图/缩略图/登记失败不发布ready；相同uploadId并发/响应丢失不重复，清理后重发仍使用原connection/revision/object keys；成功后删除不自动重建；完成结果24小时保留；403有界清理至attention；未知put/delete不隐式重试；disabled暂停恢复；旧故障先按状态筛选再分页；未完成操作阻止删除其修订/凭据。
- 引用竞争使用真实数据库及实际对象，控制两个受理顺序，验证文章正文/封面、内容版本和站点图不能新增引用到deleting媒体，引用先提交则删除409。远程删除等待期间无关文章仍可写，证明网络I/O没有持有数据库事务。
- 已复现“转义的文档代码样例被误当成图片引用”，改为解析真实HTML属性；新增样例及绝对平台URL用例通过。文件键按统一codec精确比较，删除检查不因正文里的普通字符串误判引用。
- 新增`1792300000000-StorageOperationRetention`前向迁移，临时SQLite及真实MySQL完整迁移/约束用例通过，并再次通过MySQL独立连接池CAS用例。未回填体验数据。
- local增加数据集标记绑定。替换/丢失媒体目录后，已验证不会创建新空写入位置或把“根不可用”当成对象已删除；恢复原卷后字节可读。正常文件操作不会初始化根标记。
- `node scripts/storage-recovery-acceptance.mjs`：两次真实SIGKILL、三次Core进程启动，3组通过。第一次在原图已写、缩略图写入前中断，重启后不重放丢失字节，attention→显式清理→原id重发固定原目标；第二次在原图删除后、缩略图删除前中断，重启继续同一删除清单，其他图片字节保持。
- 故障脚本仅对指定操作的lease时间做测试推进，未缩短生产lease；不是机器断电或真实云网络故障证明。临时SQLite/媒体/日志全在父进程拥有的独立目录，退出后清理。
- 最新Core产物再次完成RustFS 11组及进程故障3组验收。所有测试仍不依赖Redis，未触及已有体验数据库或云桶。

P3本地检查点：`47041a1`。

## 管理入口权限（P4 / 4.1）

日期：2026-10-19。新增独立storage导航、SSR入口和BFF精确路由/字段白名单。Admin 40项HTTP/BFF测试通过，包含普通file权限拒绝、只读POST拒绝、Origin先行拒绝、write-only凭据字段、响应去除内部根身份/凭据引用/秘密、409和恢复503保留安全原因码。权限目录对账通过。

隔离真实浏览器已验证只读角色可查看且无写能力；当前完整UI/C端组合仍在验收，4.2–4.4未据此提前勾选。调试采集的项目边界已同步Admin接入指南，未创建或提交任何外部反馈。

## 后台、SDK与实际主站（P4 / 4.2–4.4）

日期：2026-10-19。`node packages/mosaic-admin/scripts/storage-acceptance.mjs --production`完成19组真实浏览器检查，[逐项结果](artifacts/p4-checks.json)。Core生产产物、隔离Admin/参考站点的实际Next生产构建、默认Portal和真实RustFS共同运行。开发模式已单独验证敏感页面切换创建新document且不挂载Harness采集；未连接用户已有标签页。

- 管理员在shadcn界面登记两个RustFS连接、独立缩略图桶、候选测试/应用及默认/用途规则。媒体真实预览/复制；丢失响应的原uploadId重试不重复；一次真实删除故障后通过后台重试完成。
- 无效候选不替换活动凭据/健康；409保留输入及掩码秘密，明确加载最新版本后才能再次提交。只读角色无写能力；中文/英文、深浅主题、360px及键盘横向滚动已检查。修复翻译重名造成的React表头key冲突，并为原生表头补充scope=col。
- 文章选择器和站点品牌选择器声明实际用途，写入成功后用SDK核对持久内容。默认切换后Local/原RustFS/新RustFS图片字节持续可读；[实际C端文章截图](artifacts/p4-storage-site-article.png)包含Local封面、RustFS正文和实际Logo，[后台截图](artifacts/p4-storage-light-en.png)展示当前连接/路由/操作。
- 真实原生注册创建两位客户端用户及另一realm。Node platform-client上传/下载私有字节成功，其他用户/realm、管理员JWT和匿名均被拒绝。停用须确认准确影响数，停用后旧图片503，恢复后同URL读回原字节。后台SSR/BFF/公开MF无存储凭据。
- 当次修正真实上游4xx明确拒绝与未知结果的区别，避免未写对象进入虚假清理；单元/HTTP夹具覆盖。原生表单/浏览器语言切换的过渡态不作为最终主题截图，生产容器阶段继续复核静止画面。
- 回归：Core相关69项、Admin40项与类型、platform-client35项、参考站点221项、client-sdk26项通过。12份双语文档共享示例编译通过；权限、SDK调用约束、包名、端口、许可、文档和严格变更校验通过。
- 影响：仅随机测试账号/凭据、临时SQLite/媒体、隔离源代码目录和自有RustFS容器/卷，脚本finally清理。Site示例依赖按仓库相对目录显式暂存，Next未读取实际.env。四家云账号/公网未执行。

P4本地检查点：`557f3b0`。未推送。

## 部署输入与启动约束（P5 / 5.1）

- 默认Compose新增可选存储根密钥/rootId映射/端点允许列表透传；RustFS叠加要求稳定根密钥并明确允许内部endpoint。默认三服务和无Redis不变。
- Zeabur校验按只读SQLite元信息区分空实例、待转换媒体及已有托管凭据：只有空实例依赖全局厂商变量，已有托管凭据仍要求独立根密钥。无法读取数据库明确失败，不打印数据库路径、凭据或查询内容。已用真实临时SQLite与模拟安装位置的独立Node进程验证模块解析。
- `node --test scripts/zeabur-deployment.test.mjs`12项通过；生成Dockerfile与canonical一致。Core69项相关回归包含已存目录部署映射撤回时503及归属不改写，延期备份保持关闭且加解密安全闸仍有效。
- 候选构建从HEAD归档及实际tracked源码diff生成，记录每个补丁哈希，拒绝漏带未提交的新源码；不再使用含已删除文件的历史硬编码补丁表。新增`--with-storage`为本次构建独立RustFS镜像。当前候选容器运行证据待5.2完成后记录。
