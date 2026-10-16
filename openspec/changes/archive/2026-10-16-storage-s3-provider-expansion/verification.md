# 对象存储扩展验收

日期：2026-10-16。源码基准：`8179a33cb60cb705d826d1f31ea460133e9a5b88`及本变更。按用户决定，本轮交付RustFS、R2、Supabase S3、AWS S3和火山引擎TOS的代码、配置与本地验证；四家云账号实测延期，保留在[后续清单](../../storage-cloud-provider-verification/tasks.md)。

## 构建与运行环境

本机OrbStack、Linux arm64，使用冻结锁文件构建三个应用镜像及RustFS入口。最终应用构建退出0，包含S3驱动、配置校验与签名URL日志修复；无镜像发布。

| 本地测试镜像 | 镜像ID |
| --- | --- |
| mosaic-storage-8f35f0a9-core:local | sha256:d067610fe6f2ff161b9531e85bb2a43a59769f0cfe8720d15b5cc1edd56b128a |
| mosaic-storage-8f35f0a9-portal:local | sha256:b793d9280af713bd12f576442ca70df77bde44e0c39d178e493b05f4a115a315 |
| mosaic-storage-8f35f0a9-admin:local | sha256:c9c5f6485fe515bbe01d69089784f2af3d1a503a5a34d53bec20d961ec66246a |
| mosaic-base-rustfs:acceptance | sha256:993bea0d83bd84970da93d6a1f7af6226d14e8e4c22ab58a1b5791343bc988a0 |

RustFS固定1.0.1，来源与Apache许可随仓库保留。应用PID1实际UID1000，RustFS实际UID10001；入口以root准备新卷后降权，不以docker exec的默认身份代替PID1检查。最后清理仅涉及旧测试配置、测试白名单和未使用的源码备份，不改变已验生产运行链。

## RustFS真实服务

独立空卷与随机测试凭据，不读取体验站数据。八项检查全部通过：新卷UID0/自定义PORT到UID10001；缺桶初始化及真实HeadBucket；原图上传、SigV4读取与SHA256；JPEG缩略图；匿名拒绝；错误凭据403；同卷重建后字节保留；删除与缺失语义。测试资源已清理。

## 完整平台媒体链

另建Core、Portal、Admin、Redis与RustFS五个production容器、两个数据卷和独立网络。口令临时生成；关闭TEST_MODE、验证码绕过及DB synchronize。平台脚本记录的11组检查全部通过：

| 检查 | 实际结果 |
| --- | --- |
| 最终镜像 | Core包含新S3实现、无MinIO实现，代理日志使用安全格式；PID1降权 |
| 干净安装 | 空SQLite与私有桶启动，Admin BFF真实Setup创建站点和管理员 |
| 真实登录 | 通过Redis/Core生成验证码，读取实际验证码后登录Admin BFF，个人资料读取成功 |
| 上传 | 真实上传公开、私有PNG，持久化文件登记并生成缩略图 |
| C端读取与授权 | Portal公开原图SHA256正确、缩略图为JPEG；私有原图及缩略图匿名403，拥有者读取正确字节且为private/no-store，未登录内容端点401 |
| 私有桶与登记 | 底层对象匿名403；真实存在但未登记的对象经平台仍被拒绝 |
| 文章使用 | 创建分类并发布引用真实图片的文章，Portal SSR包含该图片；删除被引用媒体返回409且图片仍可读 |
| 真实删除 | 删除未被引用的私有图片后，原图和缩略图对象均消失 |
| 通用验收脚本 | 在RustFS真实运行供应商脚本，UTF8元数据、流/签名读取、列表、匿名拒绝与对象清理通过 |
| 同卷重建 | Core和RustFS同时删容器并保留各自卷重建，SQLite账号/文章、原图字节保留；原会话仍有效，重复Setup返回409 |
| 日志 | 本次Core日志没有S3签名查询串 |

五个临时容器、两个卷和网络均删除成功；没有启动、修改或删除原体验站及其他项目资源。

## 默认local与仓库检查

默认local仍无需对象存储容器。使用同一批最终应用镜像执行隔离的12组空卷Setup、配置缺失、私网前后端消费与保留卷重建检查，全部通过；媒体目录探针SHA256为`13fb8abbb0d05905a3caedc03646244a53a1c9a63ebfa5b97131484602292f35`。四个容器、数据卷和网络均清理成功。真实图片和文章链路见上面的RustFS检查及既有local媒体验收。

存储定向Jest共7个suite、112例，Zeabur配置9例，Core构建、包命名、许可与端口检查通过。代理URL测试已加入默认Jest白名单，避免指定文件却因白名单遗漏而未运行。Compose的默认CMS、CMS加RustFS、开发与旧生产文件均通过无秘密值环境的配置语法检查；旧生产拓扑仅声明语法检查，不宣称已完成当前后台部署。

文档与规范按[存储指南](../../../../docs/STORAGE.md)更新，正式规范同步后归档。整体状态只在[发布需求§9](../../../../docs/PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)维护。

归档后`pnpm check:docs`通过（258份文档、907处引用），`openspec validate --specs --strict`为72项通过、0失败；两个变更归档前严格检查通过，`git diff --check`通过。云验证变更保持进行中，四项实际验收均未勾选。

## CI基线问题

提交`0cbe451`的文档、包名、SDK使用、端口和Zeabur配置CI通过；[MySQL结构检查](https://github.com/Morphicai/morphixai-cms/actions/runs/38893219825)实际完成全量迁移，但schema:log仍有291条差异，因此失败。相对`8179a33`，所有迁移和其他实体均未修改；对唯一改动的OssEntity构造两版MySQL Table元数据，16列、默认值、索引等物理定义完全相同（SHA256：`9857de999e15c3cb83890a051842980c585d37d7180223da9adec4c7401ad39b`）。该比较没有打开数据库连接，也没有执行schema同步。它证明存储类型更新未改变物理表定义，不证明MySQL现有差异已修复。

[权限CI](https://github.com/Morphicai/morphixai-cms/actions/runs/38893220220)首先在读取seed-definitions时缺少brand构建产物；工作流补上brand构建并使用项目Node22。品牌构建、权限码检查、目录对账及种子fixture校验本地通过。继续执行权限快照时复现既有`GET /public/site ×2`扫描器错误，尚未修复。两项CI基线问题保留在[开源准备清单](../../public-build-open-source-readiness/tasks.md#3-ci基线收口)，不因存储链路通过而标记整版CI通过。

同期[Built-in Auth Provider E2E](https://github.com/Morphicai/morphixai-cms/actions/runs/38893219835)也失败：MySQL历史用户夹具插入时缺少必需user_id；SQLite向导用例断言默认username-password不存在，但实际已有该默认连接。本轮未改动这些工作流、夹具和认证默认种子；需要按当前模型核对并复验，已列入同一清单。此结果不替代或否定上面真实production Setup/验证码登录的存储专项结果，也不作为认证整版通过证据。

## 修复及边界

旧文件缓存会将完整临时URL写入debug日志，并把含URL/请求头的Axios异常继续抛出。使用合成签名复现后，改为仅记录provider/key和HTTP状态；定向测试验证合成签名不出现在日志和抛出错误，真实平台日志同时检查无S3签名查询。

元数据provider列仍是原varchar定义，只更新TypeScript、Swagger与输入校验，不执行物理数据库迁移，不回填旧MinIO记录、不复用MinIO数据目录。保留local和aliyun；移除MinIO运行时依赖、旧配置及专用测试残留。

未执行：四家云账号连接/桶权限实测、Zeabur实际构建与部署、公网域名/TLS及浏览器安全Cookie验收、AMD64和最低资源验证、跨实例备份恢复、旧MinIO数据迁移。此次loopback HTTP请求配置HTTPS origin并手动携带真实登录Cookie，仅证明API/私网链路；不能据此宣称浏览器HTTPS会话通过。RustFS单卷重建不代表集群HA或完整备份恢复。后续云端测试使用[供应商脚本](../../../../scripts/storage-provider-acceptance.mjs)和受保护配置，不把凭据写进对话或仓库。
