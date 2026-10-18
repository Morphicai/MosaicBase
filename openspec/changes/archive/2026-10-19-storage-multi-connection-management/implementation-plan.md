# 实施阶段与验收计划

本计划消费[T18需求](../../../../docs/STORAGE_MANAGEMENT_REQUIREMENTS.md)、[方案](design.md)与本变更[行为规范](specs)。实际完成情况以[tasks](tasks.md)和[验收证据](verification.md)为准。五个阶段按顺序推进，每阶段保留实际验收及范围后提交代码，全部完成才同步正式规范并归档。

## 1. 阶段出口

| 阶段 | 使用者可验证的结果 | 出口及对应验收 |
| --- | --- | --- |
| P1 文件归属与默认安装 | 全新local安装仍可上传/读/删；文件、对象、连接与平台URL分离；确定的旧夹具一次性归属后原图/文章/Logo继续访问 | 临时SQLite及新表MySQL迁移、local真实字节/权限/URL、旧夹具转换/歧义拒绝、旧工厂删除；A01/A03/A11/A15 |
| P2 多连接与动态控制API | 通过授权API登记/验证RustFS，切换默认或用途规则，新旧对象同时可读；候选失败不影响active | 真实RustFS和两个私有桶、原子规则/状态/凭据更新、停止上传/停用恢复、在途快照与缓存隔离；A02–A09 |
| P3 完整失败恢复 | 重复请求、登记/对象错误及进程退出均有可定位结果；未清理对象不会丢失或误删他人 | 真实DB竞争、对象故障、租约/重启、受管引用与删除竞争、明确attention/重试；A06–A12 |
| P4 后台/SDK/C端闭环 | 管理员在后台完成连接测试/应用/路由/停用；编辑者按原流程用图；SDK上传与C端新旧图片真实可用 | 中英/主题/360px/键盘/冲突保留输入，真实平台SDK及文章发布/Logo/私有读取；A10/A11/A13–A15 |
| P5 生产组合与交付 | 当前镜像的无Redis默认安装、多存储并存、切换和保留卷重建均可复验 | 独立Compose/空卷/真实RustFS，镜像/源码绑定及记录/文档/正式规范；A01–A16适用组合 |

P1先完成正确资源身份与新调用路径，避免在活动provider路由上叠加多实例；P2解决目标选择，P3收口跨系统失败；P4使用真实控制面，P5核对最终部署闭包。P1/P2已需具有操作记录及固定快照，不能等P3才给远程请求补登记；P3的重点是补齐全部恢复出口和故障验收。

任一阶段实际修改接口时，相关仓库调用方、类型、测试和说明在该阶段同步，不用兼容别名把破坏留给后续阶段。P4负责完整使用体验与新增界面，不是延后修复P1调用方的理由。配置修订/候选只管理存储配置，不构建复杂发布平台。

## 2. P1：资源模型和现有入口收敛

### 工作范围

- 添加连接/修订/凭据/策略/MediaObject/操作模型和TypeORM迁移；给已有媒体增加归属、生命周期和owner类别。使用外键、唯一平台fileKey及查询索引，删除不得级联媒体。
- 以明确config输入创建驱动，通过Registry和FileService访问；移除环境全局工厂、静态工厂及Controller实例缓存。原图和缩略图均用显式locationKind和objectKey。
- 统一平台fileKey codec与URL构造，公开proxy、管理私有content和C端私有client-content共享FileCatalog授权/定位。站点/文章校验同步使用该目录。
- 提供默认local首次引导和只读归属盘点/显式转换工具；不运行体验数据apply。结构升级后未完成归属的文件请求返回setup_required，不回退旧工厂。

### 出口证明

临时新SQLite完成Setup、上传原图/JPEG缩略图、匿名公开/私有拒绝、拥有者读取/删除、保留目录重启。两个Local root或明确目录连接写入同名物理对象，平台URL区分；盘点夹具含可确认旧S3后缀、Local及阿里云双桶缩略图描述、provider多余query、编码及歧义重复key。明确归属后实际字节与文章/站点引用保持；歧义不得部分apply。

新迁移在临时MySQL空库执行并回读约束/索引；不把新表通过当作既有整库schema漂移修复。若MySQL环境不可用，P1对应任务保持未完成而非默认略过。

## 3. P2：多连接控制面和动态生效

### 工作范围

- 凭据采用独立根key与不可变加密秘密版本；控制面安全投影，明确日志排除；local不要求远程密钥。
- 创建draft连接/修订、探测当前revision、清理探测对象，再通过configuration/commit应用。所有位置字段首版冻结；部署限制rootId/endpoint，不从请求接收任意路径。
- 默认位置和精确用途映射采用设计中的四个purpose。文件business仅归类，权限验证后才能受理用途。
- 实例租约固定revision；旧实例待在途完成才销毁；配置每次受理核对数据库状态。变更状态、路由和修订同一短事务完成。

### 出口证明

通过实际API在隔离local+RustFS中创建一个RustFS主桶和另一连接的独立桶，构造相同物理键但不同字节。上传/读取/缩略图/签名/缓存/删除均保持隔离。

阻断一次上传的实际对象写入，提交新默认后开始第二次上传，再释放第一次，核对两次对象和登记目标；用受控S3验证端模拟旧凭据/新凭据的轮换并同时验证真实RustFS。测试/应用失败保留active修订；过期表单409；默认/规则引用冲突、停用缓存命中、恢复及含在途依赖删除均有实际断言。

## 4. P3：持久操作与故障收口

### 工作范围

- 上传idempotency按actorScope隔离，fingerprint冲突拒绝；远程put之前已有pending文件、完整对象清单和操作id。
- 原图/缩略图都确认后才ready；不把“原图成功”误当全部成功。写入响应丢失、最终登记失败、对象删除部分成功均有可识别结果。
- 受管引用保存与删除受理共同参与短事务gate，待删除文件不被新增引用。
- CAS认领/续租/有限退避及attention人工重试，重启根据journal恢复明确对象；不自动重放已丢失字节，不扫描整桶或删除未登记前缀。
- 待处理对象阻止相关连接/修订/凭据回收。客户端断开/流关闭正确释放Registry租约；不会销毁仍在使用的旧revision。

### 出口证明

观测真实对象及数据库，在原图put后、缩略图put后、最终登记前和删除中途注入失败/退出；关闭并重开所有数据库连接和进程后核对journal、剩余对象、访问语义与清理范围。模拟对象服务403、超时、不确定响应及清理失败，保留attention及可重试反馈。至少两数据库连接竞争同一uploadId、连接停用、配置保存和引用/删除，不以mock函数调用次数替代行为结果。

## 5. P4：管理后台、API/SDK与主站体验

### 页面及调用

| 使用者 | 流程 |
| --- | --- |
| 存储管理员 | 列表→登记连接→填写候选→测试→应用→编辑默认/用途映射→查看文件使用/操作→停止上传或停用/恢复 |
| 普通编辑者 | 媒体上传/选择/预览/复制/删除，看到安全连接名称；不能读取或更改连接配置 |
| 内容编辑者 | 文章图片选择器传article-image，上传并发布；不选择厂商，不把私有或pending文件放进公开内容 |
| 站点维护者 | Logo/SEO图片使用site-brand；修改默认位置后旧Logo仍能访问 |
| SDK业务 | 同一uploadId显式重试，返回同一文件或明确状态，C端私有contentUrl验证当前会话及归属 |

新增permission目录、导航与BFF接口同时变更；后台写Origin、只读路由/按钮、权限目录对账需验收。secret表单仅写入当次值，回读/导出/错误不含值；不使用原生select或新组件库。

SDK返回`id/fileKey/url/thumbnailUrl/contentUrl/uploadId/operationStatus`的明确投影，删除无必要的raw内部记录依赖；仓库内调用方按新类型同步，不新增旧字段别名。客户端一次操作显式生成并持有uploadId，SDK不自动写入持久浏览器凭据，不给失败写入增加隐藏重放。

### 出口证明

浏览器真实Core+Admin+Portal/Mosaic Site，后台添加/应用RustFS并改默认，然后上传、发布、打开旧文章/新文章/Logo；中文/英文、深浅色、360px及键盘、测试失败/409冲突输入保留。第二主体/匿名拒绝私有文件，私有C端SDK读取可用；管理与客户端相同字符串id不能互认拥有者。确认公开MF/HTML/日志/普通接口无存储秘密。

## 6. P5：生产组合和收尾

- 更新根/Zeabur构建入口、环境模板和启动校验：local无需根key，远程托管凭据需独立稳定key；RustFS拥有独立卷，原有已存policy不被env覆盖。
- 当前源码构建默认三镜像及RustFS，保留默认无Redis；Notes仅作为可选回归，不成为存储必需服务。
- 独立Compose、新卷和随机凭据完成Setup→连接测试/应用→切换→旧/新媒体→文章/Logo/SDK→重启与保留卷重建，核对字节/权限/状态/秘密隔离。
- 记录源码提交/补丁哈希、镜像ID、真实CPU/数据库/存储和未执行边界，清理自建容器/卷/凭据；已有体验数据不参与验收。
- 更新当前存储/媒体/部署/SDK指南、总状态和正式规范后归档；云账号验证继续独立，不把本地RustFS当成四家云已验。

## 7. 调用流程伪代码

以下只说明责任和事务边界，不是应用实现：

```text
saveCandidate(actor, draft, expectedRevision):
    authorize storage:write
    validate immutable locator / allowed fields
    encrypt new credential with storage root key (if supplied)
    short transaction through writeGate:
        reject stale editor
        persist candidate revision and safe audit
    return safe metadata; active pointer unchanged

testCandidate(actor, storageId, revisionId):
    register bounded probe operation for this exact revision
    lease = registry.acquire(admitted probe)
    outside transaction: put / head / get / sign-if-supported / delete own probe objects
    record validation only for that fingerprint; preserve cleanup failure
    release lease

commitConfiguration(actor, expectedConfigRevision, changes):
    short transaction through writeGate:
        reject stale editor
        check tested revisions and all resulting default/rule/state references
        apply the entire configuration and safe audit, or nothing

upload(actor, uploadId, file, purpose):
    verify permissions / validate file / prepare original and optional JPEG
    short transaction through writeGate:
        find same actor+uploadId; reject mismatched fingerprint
        return existing complete result / report in-progress when applicable
        resolve authorized purpose against committed policy
        persist pending media, object plan and exact storageId/revisionId
    lease = registry.acquire(admitted operation)
    outside transaction: upload exact objects using lease
    short transaction: mark ready and complete, or mark cleanup required
    release lease; return a confirmed platform result

read(platformFileKey, actor):
    resolve unique MediaObject and parent media
    snapshot-check ready / visibility / owner / connection state and active revision
    lease = registry.acquire(admitted read)
    after authorization: read isolated cache or driver stream
    keep lease until stream close/error/cancel

delete(actor, fileId):
    short transaction through writeGate:
        authorize and check ready media plus managed references
        mark deleting and persist original/thumbnail target list
    outside transaction: delete only that list using the admitted connection
    short transaction: finalize deletion, or retain cleanup/retry state
```

## 8. 需求追踪与验收映射

| 功能要求 | 实施归属 | 重点验收 |
| --- | --- | --- |
| STM-01 多连接 | P1模型/Registry，P2实际后端，P4展示 | A02/A03/A13 |
| STM-02 动态边界 | P1不可变locator，P2候选/应用，P5部署约束 | A04/A06/A07/A16 |
| STM-03 验证 | P2探测与安全应用，P3探测清理 | A07/A09/A12 |
| STM-04 上传规则 | P2用途授权和精确策略，P4表单/调用 | A04/A05/A13 |
| STM-05 文件归属 | P1目录/对象，P2多连接，P4引用 | A03/A04/A14/A15 |
| STM-06 在途一致性 | P1操作受理，P2租约轮换，P3故障 | A06/A08/A12 |
| STM-07 生命周期 | P2配置状态，P3依赖检查，P4影响反馈 | A09/A10/A13 |
| STM-08 缓存/权限 | P1授权入口，P2缓存隔离，P4用户链路 | A03/A09/A11/A14 |
| STM-09 并发恢复 | P1持久记录，P2短事务，P3完整恢复 | A06/A08/A10/A12 |
| STM-10 密钥/权限 | P2加密/日志/目录，P4BFF/表单，P5注入 | A05/A07/A11/A16 |
| STM-11 使用闭环 | P4后台/SDK/主站，P5最终组合 | A13/A14/A16 |
| STM-12 安装/数据 | P1引导/转换，P5保留卷重建 | A01/A15/A16 |

| 证据类型 | 可以证明 | 不能证明 |
| --- | --- | --- |
| 临时DB/协议测试 | CAS、约束、配置冲突、授权、错误映射及秘密不回读 | 真实云桶权限或公网可达 |
| local + 真实RustFS多桶 | 字节、缩略图、相同对象键隔离、签名、重启和平台媒体链 | R2/Supabase/AWS/TOS账号或跨云故障切换 |
| 受控延迟/失败对象服务 | 在途轮换、响应丢失、部分删除和清理范围 | 真实厂商行为完全相同 |
| 当前production镜像/浏览器 | 当前构建闭包、UI/API/SDK/主站与本地HTTPS | 未执行的Zeabur、额外CPU、多实例/容量 |

## 9. 完成条件

本变更内的适用任务全部有实际证据；历史地址/媒体引用不因默认切换失效；无运行时旧工厂/默认provider回退；秘密保护、持久残留和权限边界可复验；当前指南和正式规范与代码一致。没有真实云凭据时云清单保持未完成，不伪造通过或索要对话中的密钥。
