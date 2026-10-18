# 文件存储与对象存储

默认安装使用`local`，上传文件和缩略图保存在Core的`/data/media`，无需独立对象服务。数据库仍保存在Core的`/data/sqlite`。选择远程存储后，Core仍需自己的数据卷保存SQLite；对象服务使用独立卷或云端私有桶。

## 供应商与配置

连接与文件归属保存在数据库中，可以同时表示多个连接。RustFS、R2、Supabase、AWS S3与TOS复用S3对象驱动；阿里云OSS使用其供应商SDK。每个文件明确记录连接，以及原图/缩略图的实际位置。

后台`/storage`集中管理连接、候选配置、上传位置和待处理操作。文件始终属于上传时选定的连接；切换默认不会搬运或重定向历史文件。

## 在后台接入连接

1. 部署者为Core配置稳定的`MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY`，并把自定义endpoint精确加入`MOSAIC_STORAGE_ALLOWED_ENDPOINTS`后重启。仅使用local时无需配置根密钥。
2. 使用具有`platform:storage:write`权限的账号进入「存储」，添加连接，填写位置及新凭据。云端桶需预先创建；后台不会创建桶或修改公开策略。
3. 保存后测试候选配置。测试包含原图/缩略图位置的实际读写和清理；通过后明确应用。单纯保存或测试不会替换当前有效凭据。
4. 在「上传位置」选择全局默认和按用途的连接。普通媒体、文章图片、站点品牌图与客户端私有媒体可以分别路由；没有设置的用途继承默认位置。
5. 停止新上传可保留历史读取；停用会使该连接现有文件的新读取失败，需确认影响数量。删除连接要求没有文件、规则、待处理操作或保留中的上传身份依赖。

失败候选保留当前有效配置。并发编辑冲突保留输入，先明确加载最新配置再处理。只有媒体权限的编辑者可继续上传/选择图片，不获得存储管理权限；`platform:storage:read`可只读查看。

| STORAGE_PROVIDER | 服务 | Endpoint | Region | 默认寻址 |
| --- | --- | --- | --- | --- |
| local | Core本地文件 | 无 | 无 | 本地目录 |
| rustfs | 自部署RustFS | http://实际私网hostname:9000 | us-east-1 | path-style |
| r2 | Cloudflare R2 | https://实际account-id.r2.cloudflarestorage.com | 驱动固定auto | path-style |
| supabase | Supabase Storage S3 | https://实际project-ref.storage.supabase.co/storage/v1/s3 | 项目实际region | path-style |
| s3 | AWS S3或其他S3兼容服务 | AWS可省略，由SDK按region生成；其他服务填实际地址 | 实际region | virtual-hosted |
| tos | 火山引擎TOS | 例如https://tos-s3-cn-beijing.volces.com | 例如cn-beijing | virtual-hosted |
| aliyun | 阿里云OSS | 使用ALIYUN_OSS_*配置 | OSS实际region | 供应商SDK |

Endpoint与region以对应控制台为准，示例里的hostname必须替换。TOS需要**S3兼容入口**；Supabase需要带`/storage/v1/s3`的S3入口。云端生产endpoint使用HTTPS；RustFS在同项目私网内可使用HTTP。

配置存在不代表云账号已验收。按用户当前决定，四家云服务先交付代码与变量，真实测试桶/凭据验收留到后续。具体范围以[整体状态](PUBLIC_BUILD_REQUIREMENTS.md#9-整体任务进度)及[云端待验清单](../openspec/changes/storage-cloud-provider-verification/tasks.md)为准；RustFS本地结果不代替云实测。

## S3环境变量

以下变量只用于**空实例首次引导**，不是动态连接的运行时来源。引导后可移除Core的厂商访问密钥；数据库中的加密凭据、独立根密钥和部署允许列表必须保留。也可以先用local完成安装，再通过后台添加远程连接。[无秘密值模板](../deploy/storage/s3.env.example)保留原有数据库、认证状态与站点配置。

| 变量 | 含义 |
| --- | --- |
| STORAGE_PROVIDER | 空实例首次引导的provider，默认local；不会覆盖已有数据库策略 |
| MOSAIC_S3_ENDPOINT | S3 API地址，含协议及必要路径；AWS原生入口可省略 |
| MOSAIC_S3_REGION | 供应商实际region；RustFS默认us-east-1，R2固定auto |
| MOSAIC_S3_BUCKET | 已创建的私有桶，同桶保存原图与缩略图 |
| MOSAIC_S3_ACCESS_KEY_ID | 后端S3访问密钥ID |
| MOSAIC_S3_SECRET_ACCESS_KEY | 对应后端秘密 |
| MOSAIC_S3_SESSION_TOKEN | 可选的临时凭据会话令牌 |
| MOSAIC_S3_FORCE_PATH_STYLE | 可选true/false；按上表默认。Supabase必须为true |
| MOSAIC_S3_CREATE_BUCKET | 默认false；仅RustFS允许显式设为true，以创建缺失的私有桶 |

云端桶应预先创建，权限至少覆盖所需桶探测、对象读写/删除与列表。驱动不设置公开ACL或修改桶公开策略，不能将公开桶当作平台媒体授权的替代。

Supabase使用Storage设置中生成的**S3访问密钥对**，不是anon/publishable/service_role API key。该S3密钥绕过RLS，只能放在Core；用户权限仍由Mosaic检查。当前接入不包含Supabase原生TUS、浏览器RLS直传或图片变换。[Supabase认证规则](https://supabase.com/docs/guides/storage/s3/authentication)

阿里云OSS继续使用ALIYUN_OSS_REGION、ALIYUN_OSS_ACCESS_KEY_ID、ALIYUN_OSS_ACCESS_KEY_SECRET、ALIYUN_OSS_BUCKET及ALIYUN_OSS_THUMBNAIL_BUCKET，CDN/endpoint为可选；它不使用MOSAIC_S3_*凭据。

## Docker中的RustFS

默认[CMS Compose](../docker-compose.cms.yml)默认是三个应用服务，无需Redis。需要自部署对象存储时追加[存储编排](../docker-compose.storage.yml)：

```sh
# 先按自部署指南填写基础配置，再填写S3访问密钥对；不使用公共默认口令。
docker compose -f docker-compose.cms.yml -f docker-compose.storage.yml up -d --build
docker compose -f docker-compose.cms.yml -f docker-compose.storage.yml ps
```

存储编排用MOSAIC_S3_ACCESS_KEY_ID/SECRET_ACCESS_KEY初始化RustFS及空实例的Core连接，必须另提供稳定的MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY，编排明确允许`http://rustfs:9000`。首次创建一个私有桶；数据库已有策略时不会用环境覆盖它，可以继续以local或后台选择的连接为默认。原图和缩略图默认同桶，也可在后台创建连接时指定独立缩略图桶。

该叠加文件同时为RustFS服务提供启动凭据，因此保持这两个Compose输入变量；若撤回Core的引导凭据，需要只移除Core侧映射，保留RustFS自己的值。后台轮换客户端凭据不会修改RustFS服务端身份。更多自定义endpoint需在部署叠加文件中扩展允许列表。

[Dockerfile.rustfs](../Dockerfile.rustfs)固定RustFS 1.0.1，准备空卷权限后以UID10001运行主进程。RustFS的`/data`与Core的`/data`是**两个独立卷**。默认只使用私网API，控制台关闭，不向公网开放对象服务或提供公共读桶。

停止时保留命名卷，不使用`down -v`。这验证单节点重建后的对象保留，不代表集群HA或跨实例备份恢复。旧开发编排只提供基础数据库/Redis/管理工具，不因默认local而要求RustFS凭据。

## Zeabur中的选择

- 使用local：按[Zeabur指南](ZEABUR.md)部署Core、Portal、Admin即可，Redis按需启用。
- 使用云存储：仍是这三个服务，先配置Core独立存储根密钥和允许列表，再从后台登记连接；也可用S3变量首次引导，不另部署RustFS。
- 使用RustFS：增加一个关联同仓库根的服务，选`Dockerfile.rustfs`，首次启动前挂载它自己的`/data`；按照[rustfs.env.example](../deploy/storage/rustfs.env.example)填写变量。Core的S3访问密钥与该服务对应，endpoint使用面板显示的RustFS私网hostname，先等RustFS健康再启动Core。

Core启动校验只读SQLite中的策略/媒体存在状态和托管凭据存在状态，不执行迁移或读取秘密。只有需要首次引导时才要求对应厂商变量；已有托管秘密始终要求根密钥。数据库不能读取时明确失败。Portal/Admin不需要存储访问密钥；它们通过Core API访问媒体。

## 业务、SDK与文件生命周期

业务继续使用[媒体接口](MEDIA.md)和[现有SDK](SDK.md)，无需按云厂商选择浏览器SDK。上传结果是平台文件key与API代理URL；管理员可读取本人私有文件，匿名只允许读取已登记public的媒体及其缩略图。

新后端保留上传校验、公开/私有、MIME、字节、缩略图、文章引用保护和删除语义。供应商错误/403不会被当作文件不存在，读取按已登记的连接和对象定位，URL中的provider不参与路由。通用S3接入不宣称支持所有供应商的ACL、对象版本、生命周期管理或原生直传功能。

切换provider、桶或endpoint不会自动搬运文件。已有MinIO配置不再支持，也不会把旧MinIO数据目录直接挂给RustFS或自动改写旧记录。若有旧MinIO实例，需要单独规划对象复制、元数据/文章引用与字节核对；本轮不清理现有local体验数据。

## 后续云端验收

为每个服务准备独立私有测试桶，通过[环境配置](ENVIRONMENT.md)的mx-env界面填写S3变量，密钥不进入Git、对话或浏览器。构建Core后可运行：

```sh
mx-env run --profile storage-r2 -- node scripts/storage-provider-acceptance.mjs
```

profile名称是示例，需在自己的mx-env配置中创建。该[验收脚本](../scripts/storage-provider-acceptance.mjs)不创建/删除桶，只在本次随机前缀内上传少量字节，校验实际流读取、签名读取、大小与匿名拒绝，再删除自己创建的对象。脚本不会输出密钥或签名URL；真实应用中的媒体/文章流程另按候选版本验收。

参考：[RustFS Docker](https://docs.rustfs.com/en/installation/container/docker)、[R2 AWS SDK v3](https://developers.cloudflare.com/r2/examples/aws/aws-sdk-js-v3/)、[Supabase兼容矩阵](https://supabase.com/docs/guides/storage/s3/compatibility)、[TOS S3 SDK](https://docs.volcengine.com/docs/TorchObjectStorage/AccessingTOSUsingAWSS3SDK?lang=zh)。

## 连接配置与稳定访问

控制API位于`/api/system/storage`，要求独立的`platform:storage:read/write`。创建连接后，先测试确切候选修订，再通过`configuration/commit`整体提交活动修订、状态、默认连接与用途映射。连接的provider、endpoint、region、桶、rootId、prefix不可变；位置变化需要新连接。陈旧`expectedConfigRevision/expectedRowRevision`返回409。

用途固定为`media`、`article-image`、`site-brand`与`client-media`，由服务端验证入口和权限；`business`只用于归类。默认位置可明确清空，没有匹配规则时停止上传，不回退到local。`draining`停止新上传，`disabled`拒绝新平台对象读取；已发出的字节和签名URL不承诺即时撤回。

| 部署约束 | 用途 |
| --- | --- |
| MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY | Base64编码32随机字节，独立AES-256-GCM存储根密钥；local无需此值，远程托管凭据需要稳定保留 |
| MOSAIC_STORAGE_LOCAL_ROOTS | 可选无秘密JSON，rootId到绝对目录的映射；未设置时只有STORAGE_DATA_DIR对应的default |
| MOSAIC_STORAGE_ALLOWED_ENDPOINTS | 无秘密JSON URL数组；后台提供的自定义endpoint必须精确命中，Supabase包含/storage/v1/s3路径 |

凭据通过授权POST写入，回读只提供已配置状态和修订身份；不回显密钥。部署变量仅用于空实例引导，已有连接使用加密快照。更换环境变量不等于在线轮换。根密钥应通过受保护环境注入，见[环境管理](ENVIRONMENT.md)。

数据库已有托管凭据时，缺失或错误的存储根密钥会拒绝Core启动，避免启动一个无法读取已有对象的实例。定时健康检查每5分钟更新检查时间和健康投影，不自动改写连接状态、默认位置或用途规则。

local根目录的`.mosaic-storage-root`由创建连接时自动生成，用于确认挂载的是同一数据集，需随媒体卷一同保留。标记缺失或不匹配时，文件操作明确失败且不重新初始化空目录，Core其他模块仍可运行。后台不接受任意路径或手填根标记身份。

公开URL保持`/api/proxy/file/:fileKey`，不暴露物理bucket/objectKey。管理端认证读取为`/api/files/:id/content`；客户端为`/api/files/:id/client-content`，都支持`variant=thumbnail`。私有内容校验owner类型、realm和用户，响应为no-store。SDK见[platform-client](../packages/platform-client/README.md)。

待处理操作通过`GET /api/system/storage/operations`按`storageId`、`status`、`page/pageSize`查看，返回`items/total/page/pageSize/totalPages`；`status=unfinished`直接查询未完成项，不会因新的完成记录而隐藏旧故障。对已停用连接的恢复保持暂停，恢复连接后再重试。上游写入/删除结果未知时进入attention，不进行隐式SDK重试或自动换连接。

确认完成的上传身份至少保留24小时；期间即使文件已删除，也不能通过删连接丢失幂等记录。失败上传明确清理后，可携带同一uploadId和相同请求重新发送字节，仍固定到原连接/修订；已经成功后由用户删除的媒体不会被重传自动重建。

## 已有媒体的明确归属转换

结构迁移不会猜测旧记录归属。未归属媒体使文件操作报告`STORAGE_SETUP_REQUIRED`，其他业务模块仍能运行。先配置并验证源连接，再用受保护进程运行：

```sh
# 先构建Core，显式提供已有数据库的DATABASE_PROVIDER及数据库连接变量。
# 命令不加载.env，不执行迁移、种子或Core引导。
mx-env run --profile deployment -- node packages/optimus-api/scripts/storage-inventory.cjs inventory
mx-env run --profile deployment -- node packages/optimus-api/scripts/storage-inventory.cjs apply manifest.json --apply
```

manifest是显式FileMapping数组，定义见[转换协议](../packages/optimus-api/src/system/oss/storage-inventory.service.ts)：每条包含fileId、盘点得到的recordFingerprint、storageId、ownerKind/ownerRealm，以及原图/缩略图的variant、平台fileKey、实际objectKey、locationKind、MIME、size及SHA256。所有对象先进行HEAD和字节验证，再在一个短事务内登记；同平台键歧义、位置未知或校验不符均拒绝整批，不重命名或部分写入。原媒体id与原URL保留。
