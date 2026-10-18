# 多存储连接与动态配置设计

## 1. Context

需求及非目标以[T18](../../../../docs/STORAGE_MANAGEMENT_REQUIREMENTS.md)为准；当前事实见[存储指南](../../../../docs/STORAGE.md)。本方案已按P1–P5实施并验收，实际范围和证据以 tasks/verification 为准。下表是`f17a161`的迁移起点记录，不作为当前实现状态。

| 现有位置 | 当前行为 / 需要消除的耦合 |
| --- | --- |
| `StorageFactory`（基准 `f17a161`） | 从环境变量创建一个实例，另有 StaticStorageFactory；两者均不能按连接区分 |
| `StorageConfigService`（基准 `f17a161`） | 管理一个活动服务和健康状态，重建会直接清空旧实例 |
| [OssController](../../../../packages/optimus-api/src/system/oss/oss.controller.ts) | 缓存活动实例，直接上传/重试/登记/删除，文件读取要求 provider 等于当前配置 |
| [文件代理](../../../../packages/optimus-api/src/system/oss/file-proxy.controller.ts) | 公开记录校验后按供应商签名，local 分支使用静态工厂 |
| `临时URL`（基准 `f17a161`） | 供应商必须匹配活动配置，缓存按 provider/fileKey |
| `文件元数据`（基准 `f17a161`） | fileKey 同时表示公开查找键和物理位置，缩略图有推导/解析URL逻辑，不能表达同供应商不同桶 |
| [阿里云适配器](../../../../packages/optimus-api/src/system/oss/aliyun-oss.service.ts) | 可以向独立缩略图桶写入，读取/签名/删除也必须明确对应位置，不能假设与原图同桶 |
| [Auth凭据](../../../../packages/optimus-api/src/system/client-auth/auth-credential.service.ts) | 已有服务端 AES-GCM 和元数据回读模式；其生命周期与认证模型绑定，不直接拿来保存存储密钥 |
| [操作日志拦截器](../../../../packages/optimus-api/src/shared/interceptors/operation-log.interceptor.ts) | 可采集原请求/响应；存储凭据写入不能使用默认请求体采集 |

## 2. Goals / Non-Goals

交付同实例多连接、可验证的动态生效、稳定文件归属和可恢复操作。主线保持单 Core/SQLite；新模型/迁移也在临时 MySQL 空库验证，不扩大现有全应用 MySQL/PostgreSQL 支持承诺。

不新增供应商，不引入服务拆分、Redis、消息队列、自动跨云迁移/双写/容灾、规则表达式或多租户引擎。普通数据库配置修订仅解决本项并发和实例生命周期，不建立制品版本治理。

## 3. 分层和模块拆分

```mermaid
flowchart TD
    Admin[后台：连接与上传位置] --> Control[StorageConfigurationService]
    Control --> Policy[(连接、修订、策略)]
    Control --> Credential[StorageCredentialService]
    Credential --> Secret[(加密凭据)]
    API[文件 API / SDK] --> Files[FileService]
    Proxy[公开图片 / 私有内容入口] --> Files
    Files --> Catalog[(媒体与原图/缩略图对象)]
    Files --> Router[StorageRouter]
    Router --> Policy
    Files --> Journal[(操作记录)]
    Router --> Registry[StorageRegistry：操作租约]
    Files --> Registry
    Registry --> Credential
    Registry --> Local[Local]
    Registry --> S3[S3：RustFS / R2 / S3 / Supabase / TOS]
    Registry --> OSS[阿里云 OSS]
```

所有模块先留在 Core 的 oss 目录，按职责分文件/子目录。拆分依据为变化原因和状态所有权：配置事务、目标选择、文件生命周期、实例资源和厂商操作分别变化。

| 模块 | 唯一职责 | 明确不持有的状态 |
| --- | --- | --- |
| StorageConfigurationService | 草稿修订、验证、激活、状态/策略原子提交、并发冲突、影响检查 | 不持有长期供应商客户端 |
| StorageCredentialService | 存储域凭据加解密和安全元数据 | 不复用Auth连接或向普通API返回payload |
| StorageRouter | 根据已验证上传用途与策略解析一个目标 | 不负责用户从URL读取历史文件的选择 |
| StorageRegistry | 按 storageId/revisionId 复用客户端，发放/释放在途租约，回收旧实例 | 不作为配置/权限/连接启停的唯一事实源 |
| FileService / FileCatalog | 文件验证、稳定地址、归属、权限、对象/缩略图、引用保护、操作恢复 | Controller和SDK不再持有供应商实例 |
| StorageOperationService | 操作登记、幂等、完成/待清理、租约及安全重试 | 不存上传明文或任意可执行任务 |
| 供应商适配器 | 对确定位置进行 put/head/get/delete/sign/list 及错误映射 | 不生成平台URL、不决定visibility/owner、不自行选择桶/默认连接 |

适配器收敛为`ObjectStorageDriver`：`put({objectKey,locationKind,bytes,contentType,metadata})`、`head/getStream/delete({objectKey,locationKind})`、可选`presignGet`和`list`，显式声明可用能力。FileService复用现有jpegThumbnail生成派生图。重构三种实现的真实方法，不增加只为旧`uploadFile/getFileUrl`调用存在的适配委托；供应商SDK和错误映射继续复用。Local不声明厂商presign能力，平台代理URL不能当作已通过的厂商签名能力。

FileMetadataService 的查询/引用能力合并到 FileCatalog；OssService 的列表投影复用同一记录源。删除 StorageFactory/StaticStorageFactory 的运行时入口、活动provider resolver和推导式缩略图路由；不保留旧调用委托层。

## 4. 数据模型与稳定身份

以下是实施模型约定，不是已执行的数据库变更。通过现有 TypeORM 版本迁移创建；外键不级联删除媒体或凭据，引用删除使用 RESTRICT 和业务影响检查。配置按 JSON 结构校验，跨实体身份/状态使用独立列，不把整个状态图塞入一个JSON。

| 记录 | 核心字段 | 约束 / 查询索引 |
| --- | --- | --- |
| StorageConnection | UUID storageId、唯一 key、name、provider、state、不可变locator、activeRevisionId、rowRevision、健康摘要 | key唯一；状态和引用查询有索引；active revision须属于该连接 |
| StorageRevision | UUID revisionId、storageId、runtimeOptions、credentialRef、validation状态/时间/指纹、createdBy | storageId索引；已创建的配置/凭据快照不原地覆盖，验证状态可更新 |
| StorageCredential | UUID credentialRef、ciphertext/iv/tag、keyVersion | 每个秘密版本独立，引用不覆盖；回读只返回已配置/来源/版本元数据 |
| StoragePolicy | 单行 main、configRevision、writeGate、defaultStorageId、按purpose精确映射 | configRevision供管理并发校验；writeGate仅为短事务串行入口，不作为用户可见配置版本 |
| 既有 OssEntity | 保留文件id、原名/业务/可见性；新增storageId、status及明确的owner类型/适用realm | storageId/status、owner/分页条件索引；旧provider不再是路由依据，展示provider由连接投影 |
| MediaObject | UUID对象id、fileId、variant、平台fileKey、lookupDigest、physical objectKey、locationKind、MIME/size/checksum | fileId+variant唯一；lookupDigest全局唯一并精确比对fileKey；fileId索引；位置和连接由file→connection明确解析 |
| StorageOperation | UUID operationId、kind、actorScope、clientOperationId、fingerprint、storageId/revisionId、对象清单、状态/lease/错误码、completedAt | actorScope+clientOperationId唯一；storageId/revisionId、恢复与完成保留期索引；fingerprint不含秘密 |

各新字符串标识使用有界varchar；枚举使用有界字符串和应用校验，不使用数据库专属enum。时间/JSON/二进制由现有数据库适配约定处理，SQLite/MySQL临时迁移均验证；不新增未经验证的Postgres运行声明。具体TypeORM列定义在P1任务中完成并接受迁移检查。

### 4.1 平台 fileKey 与物理 objectKey

- `fileId`继续使用现有媒体身份；平台`fileKey`是公开入口的唯一查找键，`objectKey`是某个连接内的对象位置。
- 新上传的平台fileKey使用随机不透明值；物理objectKey在配置的prefix下包含operationId和variant，提前确定，重试不生成另一组未登记键。
- 原图/缩略图都登记MediaObject；`locationKind=original|thumbnail`选择连接里明确的桶/根目录槽位，适配器不得由文件名推断桶。
- 已有可唯一识别的平台fileKey在一次性迁移时直接保留，原图和缩略图分别登记，不为它们添加新的别名表。归属明确后原有平台路径仍可用。
- 两个桶可有相同physical objectKey，但其平台fileKey不同；文件权限始终从其父媒体记录取得。
- 平台键按统一codec得到的完整UTF-8字节计算SHA256 lookupDigest作为唯一查找索引，并比对原键；不依赖MySQL默认不区分大小写的排序规则。迁移遇到同键歧义必须拒绝，不用字符串大小写转换来“修复”冲突。

### 4.2 平台地址和接口迭代

保留`GET /api/proxy/file/:fileKey`作为通用公开图片入口，按MediaObject→OssEntity→storageId读取；去掉`provider`的读取/路由语义。未声明查询参数不参与目标选择。已有URL中携带的provider不能切换后端，也不需要运行时旧provider兼容分支。

保留`GET /api/files/:id/content`为经过授权的媒体读取，并支持明确variant；Admin BFF继续按自身会话转发。平台生成URL统一由FileCatalog负责，不再由厂商驱动拼接。既有原图/缩略图路径通过同一个资源查找协议读取，不保留按旧后缀猜测对象的分支。

C端私有读取使用`GET /api/files/:id/client-content`，复用现有ClientUserAuth/ClientResource校验，再由同一FileService验证ownerKind/client realm/userId；不把管理端JWT与客户端Cookie混为同一凭据。API/SDK返回当前调用者适用的认证contentUrl，公开url仍是唯一平台查找入口；私有url不能因持有文件ID绕过会话。新增路径承载真实不同的身份边界，不作为旧接口别名。

新SDK/调用方不发送provider、bucket或physical objectKey。C端/文章/站点使用平台URL；站点Logo和文章引用校验复用FileCatalog，停止分别解析provider参数。原有URI编码按一个统一codec处理，迁移和HTTP测试覆盖斜杠、中文及百分号编码，避免通过重复解码选中其他资源。

## 5. 连接配置和密钥

### 5.1 不变位置与候选修订

locator包括provider、endpoint、region、原图/缩略图桶、prefix、本地rootId等会决定对象位置的字段。首版locator创建后冻结；修改桶/端点/区域/目录时建立新连接，不尝试以“同字节探测”证明两个位置等价。显示名称/备注可修改；超时等运行参数及凭据通过新修订处理。

连接可以同时有正在使用的修订和未启用候选修订。保存候选不会影响当前activeRevision；测试候选后仍需明确应用，避免“保存未验证凭据”立即破坏历史读取。

### 5.2 密钥来源决定

首版提供本地托管的加密凭据：使用独立`MOSAIC_STORAGE_SECRET_ENCRYPTION_KEY`，Base64编码32随机字节，AES-256-GCM、随机IV及关联数据绑定storageId/credentialRef。秘密密文独立保存，只有StorageCredentialService和运行适配器可解密。使用AuthSecretCipher的安全模式但不复用Auth凭据记录、主密钥或前端CryptoUtil。

local无需该key；使用托管远程凭据时必须已配置稳定根key。根key由部署者用受保护环境注入，不能在后台表单写入、自动生成后丢弃或落库。不增加强制的外部Secret Manager，后续需要时可增加来源适配；首版不将其标为已有能力。

环境中的现有S3/阿里云变量只用于首次/显式导入：由受保护进程将凭据封装为托管秘密快照。引导完成后运行实例不再读取这些全局凭据；后台动态轮换立即创建新的托管版本。更新容器env不会自动覆盖数据库或伪装为在线轮换。配置/执行密钥操作遵循[morphix-env](../../../../docs/ENVIRONMENT.md)，只检查字段名，不输出实际值。

控制API和BFF仅接受授权POST秘密写入，不回显旧值；请求体、响应和异常不使用默认日志采集。显式记录安全审计摘要（操作者/目标/revision/动作/结果），禁止把payload、签名URL或供应商请求头交给通用OperationLogInterceptor。

### 5.3 本地目录和endpoint限制

部署通过`MOSAIC_STORAGE_LOCAL_ROOTS`声明rootId→绝对目录的无秘密JSON映射，缺省仅允许现有`STORAGE_DATA_DIR`对应的default根。后台只能选择rootId和受验证相对prefix，不能输入任意绝对路径；realpath/symlink边界校验保持。映射改变或卷未挂载明确失败，不重新指向临时目录。

local连接创建时，在受管根目录生成或读取`.mosaic-storage-root`，将其UUID保存为locator中服务端分配的rootIdentity；控制API不接受调用者指定该值。普通对象操作及健康检查只校验标记，不重新初始化目录。卷丢失、映射指向其他数据集或标记缺失时返回明确不可用，不能把文件不存在当成清理完成。迁移数据集时同时保留根标记。媒体卷不可用不会阻止其他Core模块启动；已有远程密文缺失/错误根密钥则拒绝启动。

云端endpoint保留现有HTTPS/路径规则，拒绝userinfo/query/fragment与凭据嵌入。RustFS私网HTTP由部署允许的endpoint列表明确授权；连接测试和签名下载不跟随到未允许host的重定向，避免后台探测变成任意内网请求器。具体无秘密允许列表为`MOSAIC_STORAGE_ALLOWED_ENDPOINTS`；修改部署级允许范围需要部署者更新环境并重启，不声称后台可绕过。

## 6. 验证、状态和原子生效

### 6.1 验证协议

测试针对确定revision/credential版本；验证指纹覆盖locator、运行参数和credentialRef。local检查目录读写/隔离；远程在本次`._mosaic_probe/{operationId}/`中验证put/head/stream/delete和所声明签名读取能力，原图/缩略图分桶均探测。使用普通数据最小化请求，端到端设置有界超时，不在测试中自动放开桶ACL或创建云桶。

探测本身先登记StorageOperation，清理失败保留唯一键及pending_cleanup，不能把失败记为通过。对一个旧revision的测试结果不能用于启用新revision；测试期间并发编辑不会改变指纹。定时健康只影响health展示，不自动改写state/default/rules。

### 6.2 连接状态

`draft`不允许普通目标选择；`enabled`按权限接受读写；`draining`停止新上传、允许历史读取和授权删除；`disabled`拒绝新的平台对象操作。控制面探测单独授权；故障恢复在disabled时暂停，恢复连接后再处理。draft候选的探测清理仍属于控制面，不开放普通上传。

所有启用/恢复都检查目标修订已验证。停止上传/停用时需在同次配置提交中更换或清除相关业务映射；若它是默认位置必须同时选定另一有效默认位置或显式清空默认。默认为空时，没有匹配规则的新上传明确返回“上传位置未配置”，不隐式回落local；同时清空默认和全部规则可停止全部新上传而保留历史读取。

历史文件存在允许停用但必须显示影响数量并确认；删除连接只允许在无媒体、对象操作、规则、待清理和在途实例依赖时进行。删除使用RESTRICT，不级联对象/文件，不通过删配置代替删文件。

### 6.3 一致的短事务入口

配置提交、上传/删除/探测操作受理、连接删除和受管媒体引用写入，统一经过StoragePolicy.main的`writeGate`条件更新作为短事务写入口。该gate不是进程锁：读取gate token后CAS更新，失败重读并有界重试；CAS成功后才读取当前策略/状态并写入操作或配置。SQLite/MySQL均验证跨连接竞争，不在内存互斥中宣称数据库原子性。

管理接口另检查`expectedConfigRevision`/连接rowRevision，陈旧编辑返回409，不因内部重试变成最后写入者覆盖。配置操作更新configRevision；上传受理只更新writeGate，不让每次上传都造成管理员表单版本冲突。

一次提交完成“激活候选/状态调整/新默认/完整规则集合”，或全部失败。网络测试、上传、签名、文件流和删除都在事务之外执行，不跨网络持有数据库锁。首版单Core吞吐边界明确；共用gate的容量与多副本需要后续专项实测。

普通文件读取用一次一致快照取得媒体状态、连接状态和activeRevision，然后取得运行租约。生效边界定义为配置事务commit：commit之后受理的新操作使用新配置；commit之前已受理的读取/上传可继续完成，不承诺撤回已发送字节或已签发URL。

## 7. 运行实例与上传路由

Registry缓存键为`storageId + revisionId + locationKind`。返回操作lease，引用计数贯穿上传、补偿、签名或完整响应流；结束/错误/客户端断开时释放。旧revision无新操作后标记retired，引用计数归零才destroy；若仍有持久未完成操作，保留其凭据/修订以便恢复。

配置事实每次受理从数据库读取；缓存命中只省去客户端构造，不能跳过权限/连接状态。轮换后新请求使用activeRevision，在途请求继续持有旧lease。健康故障不将旧文件转发到另一连接。

### 7.1 首版可信上传用途

`business`继续作为媒体归类字段，不再兼任路由授权。新增有界`purpose`，由路由和当前权限验证；配置规则只映射这些已知用途，不支持任意字符串脚本或厂商参数。

| purpose | 入口与授权 | 规则未设置时 |
| --- | --- | --- |
| media | 后台普通媒体上传，platform:file:write | 全局默认 |
| article-image | 文章媒体选择器，file:write且content:write | 全局默认 |
| site-brand | 站点Logo/SEO图片，file:write且document:write | 全局默认 |
| client-media | client-upload入口依据现有ClientResource策略和实际会话直接赋值，调用者不能冒充后台用途 | 全局默认 |

未来业务新增purpose需有服务端声明/验证并同步SDK，不允许后台凭空创造授权能力。匹配的规则目标故障/状态不正确即失败，不能改用默认位置；平台端点仍验证当前主体和公开上传权限。

## 8. 文件操作、失败与恢复

### 8.1 上传

1. 验证主体、类型/大小、用途；计算内容SHA256和请求指纹，需要缩略图时在内存生成JPEG并确定元信息，避免codec失败后才发现对象已写入。
2. 客户端为一次用户上传生成UUID `uploadId`，同一文件显式重试沿用该值；指纹覆盖主体、用途、业务、可见性、字节、缩略图参数。相同uploadId不同指纹返回409。
3. 短事务受理时选择storageId/activeRevision，先保存Oss pending、MediaObject计划与操作清单（包括可能写入的全部键），提交后才调用供应商。
4. 取得固定revision lease，在同一已知objectKey上执行有界put/retry；原图和缩略图全部完成并核对后，以短事务发布媒体ready和操作complete。上传返回当前安全媒体投影；pending媒体不能被代理/选择器/文章引用。
5. 重复uploadId已完成则返回同一媒体；进行中返回409及可重试状态，不另建一次上传；状态未知时先查询/处理该操作，不自动换目标或生成新键。

上传失败、登记失败或连接中断时转为pending_cleanup；只清理操作清单内本次确定的键。丢失响应时不能简单重传另一桶；使用head/必要流校验确认本次对象结果。不能确认上游完成或删除结果时保留待处理状态，不宣称“已清干净”。重启后的未完成上传不自动重放丢失的请求字节：结束失效执行租约、核对/清理已知对象，原uploadId客户端重新发送文件后才能继续同一明确目标。

### 8.2 删除与引用

受理删除先验证媒体拥有者/权限、连接状态和全部受管引用，短事务将ready→deleting并登记原图/缩略图清单。对象删除在事务外执行；已不存在视为该对象完成，403/网络错误不能当不存在。全部确认删除后才移除媒体/对象记录并完成操作；失败保留归属和清单，页面可见“删除待重试”，不当作可继续引用的正常媒体。

文章版本和站点配置写入平台媒体引用时，在其现有事务中通过相同gate和FileCatalog校验媒体ready；删除受理与引用保存不会一个检查后另一个插入。引用保护只承诺当前受管内容/站点范围，不假装能发现仓库外任意复制的链接。

### 8.3 恢复机制

使用既有Core定时能力，每轮有界扫描StorageOperation的status/nextAttemptAt；持久lease token/截止时间用CAS认领，不创建通用任务平台。上传/删除任务执行有超时，活跃操作续租；本机Registry/lease计数保护仍运行的请求。对可能仍在上游执行的写入，不能只凭本地超时就并发清理；待执行者结束/确认后才继续，无法确认则保持需重试状态并反馈。

首版自动重试使用有限次数和退避（最多5次、每轮最多20项）；仍失败进入attention状态，授权管理员可显式重试。后台重试再次核对目标/权限/状态，只操作既有清单，不能提供任意objectKey。停用连接时暂停该连接的对象恢复，重新启用验证后继续；不会丢弃未清理事实。

不保存文件字节到数据库，不列桶全量扫描来猜测孤儿，不把全局Map或仅一次HTTP响应作为完成事实。成功请求持有的记录和残留记录保留期限在恢复策略中明确：complete幂等记录至少24小时，未完成/attention记录不因TTL自动删失；旧凭据只有无操作和运行租约引用时才可回收。

## 9. 媒体读取、签名和缓存

公共代理先查唯一平台fileKey/variant，验证父媒体ready/public及连接未disabled，再取得当前有效凭据的lease；使用适配器流读取，不通过签名HTTP回拉本机。私有入口验证明确的ownerKind及client realm，继承平台MIME/no-store/安全响应头；管理员与C端同字符串ID不能互认拥有者。

缓存在授权/状态检查之后查找。二进制缓存键包括storageId、locator指纹、variant/objectKey及对象内容版本；临时URL缓存另包含revision/过期策略。凭据轮换使新签名缓存miss；状态更改在平台每次新请求检查，不能靠清一个本机缓存实现撤权。私有二进制不进入public缓存。

厂商签名能力保留供适用内部调用和验证，最长TTL首版收敛到15分钟；平台API不返回可当永久内容URL的签名地址。已经签发的URL与开始传输遵守实际有效期，不承诺停用瞬时撤销。

## 10. 管理接口、权限及页面

新增明确权限`platform:storage:read/write`；file权限仅管理媒体，不获得连接/密钥控制权。目录、守卫、Admin导航、BFF白名单和权限测试同步；不自动给普通编辑角色添加storage:write。依现有超级管理员/角色委托机制授权，不增加匿名或MF控制面入口。

| Core接口（/api下） | 用途 | 主要并发输入 |
| --- | --- | --- |
| GET system/storage/configuration | 当前安全连接摘要、策略、configRevision及验证/健康状态 | 无秘密回读 |
| POST system/storage/connections | 建立draft连接与不可变locator | 唯一key、expectedConfigRevision |
| PATCH system/storage/connections/:id | 名称/备注 | expectedRowRevision |
| POST system/storage/connections/:id/revisions | 创建候选运行参数和write-only凭据 | expectedRowRevision |
| POST system/storage/connections/:id/revisions/:revisionId/test | 测试确定的候选并清理探测对象 | 测试操作id |
| POST system/storage/configuration/commit | 原子应用修订/状态/默认位置/用途映射，含停用影响确认 | expectedConfigRevision、变更集合 |
| DELETE system/storage/connections/:id | 无依赖时删除连接 | expectedConfigRevision |
| GET system/storage/operations | 安全操作摘要，连接/状态筛选 | storage:read |
| POST system/storage/operations/:id/retry | 重新处理已登记待处理对象 | storage:write、既有operation id |

错误输出为稳定code及安全上下文：validation/forbidden/notFound/configurationConflict/connectionUnavailable/uploadInProgress/cleanupPending；不能包含供应商请求对象、credential密文/明文或签名查询。HTTP分别使用400/403/404/409/503等明确语义。

Admin新增“存储”工作区，连接表/编辑对话框、验证与应用分别操作，显示最近测试对应候选与正在使用修订的区别。上传位置编辑页整体提交默认/规则/状态，冲突保留输入并提供刷新。停用有文件时列影响数量并确认，正在上传和待清理分别表达。媒体卡片/列表显示连接名和上传/删除待处理状态；已有文件选择器不选择厂商，文章/站点传递purpose即可。

页面复用现有shadcn和字典，不构建新的设计系统；验收中英文、深浅色、360px和键盘操作。BFF所有写入验证Origin，并只转发白名单字段，秘密POST不记录请求体。

## 11. 部署引导与现有数据

### 11.1 空实例

TypeORM正常迁移后，由显式存储引导在尚无StoragePolicy时建立默认连接。默认local直接对受管目录进行实际探测；远程沿现有受保护环境读取一次，必须有存储根key，验证后导入托管revision。云端不自动创建桶；RustFS保持显式允许创建私有桶的部署行为，后台普通探测不创建桶。

引导使用同一配置服务/gate，过程失败不写“已启用”状态，不静默回到local。已有policy时完全保留后台选择，部署环境不能覆盖；Core健康继续分别表达数据库/API与存储就绪，不将云存储可用性伪装为全平台可用。

### 11.2 现有实例一次性处理

不在TypeORM DDL迁移中读取私有env、访问云或猜测文件归属。结构迁移后进入可诊断的storage setup_required状态；相关文件操作503，其他模块仍按现有故障边界运行。

交付只读盘点及显式apply引导命令，通过受保护进程运行。盘点输出非秘密统计/冲突/所需映射，输入由操作者明确选择记录范围和源连接；使用provider、object位置、原图/缩略图URL与实际HEAD/字节核对建立证据，不能仅凭provider批量归属。

- 归属可确认：保留原媒体id和平台fileKey，登记两类MediaObject及所属桶，统一codec验证原地址/文章版本/站点图片仍可读。
- 同平台fileKey冲突、未知缩略图位置、账号/桶/拥有者类别不能确认：停止该范围apply，输出需补映射信息，不自动重命名或迁移猜测。
- 仅历史测试基线需要重建：使用项目结构管理机制并给出模块范围/记录及对象清单；没有授权不清理体验数据库、媒体、文章或账号。
- 完成一次性转换后，生产请求不再读旧storageProvider字段选择后端，不保留旧工厂或env后备。原URL中无路由作用的多余查询不需要专门兼容代码。

使用确定测试夹具而非体验数据完成这套迁移验收。本方案制定阶段未读取或盘点真实站点数据，不声称现有体验文件已可自动归属。

## 12. 风险 / 取舍与验收边界

| 风险 / 取舍 | 对应措施 |
| --- | --- |
| 同时更新配置、上传和删连接可能竞态 | 短数据库gate + expected revision + 先持久登记再远程操作，跨连接竞争验收 |
| 数据库与对象服务无跨系统事务 | pending/ready/deleting + 操作清单/有界补偿，失败不虚假成功，无法确认保留attention |
| 旧凭据被上游立即撤销 | 显示在途/待清理依赖，说明撤销时机，不能承诺平台阻止外部撤销 |
| endpoint/本地目录动态管理扩大访问面 | 冻结locator、部署级允许范围、路径realpath校验、管理权限和探测限制 |
| 兼容旧数据会诱发长期后备分支 | 一次性明确归属转换，未知范围阻止apply，运行时只保留新模型 |
| 全局短事务gate限制高并发 | 首版单Core边界明确，网络操作全部移出事务；多副本/容量另验 |
| 假云服务不能证明真实账号 | 使用local+真实RustFS+同供应商多桶验证协议，云账号清单继续未勾 |

分阶段任务与A01–A16映射见[实施计划](implementation-plan.md)。无影响本次实施范围的开放决策；操作日志保留天数、分页默认值等小参数可在任务中沿项目约定确定，不扩展为新治理平台。
