# 验收与剩余边界

基准提交 `29e1b65`；日期 2026-10-15。此变更仍进行中，不是公开发布证明。

## 许可与资料

- 根 MIT 版权为 `2026 Morphix`，32 个直属自有 workspace/root 元数据一致；13 个可分发包各自保留根 LICENSE。`pnpm check:licenses` 校验源码许可与包内文本。
- 根安全/贡献/第三方/未发布变更资料已补；贡献没有额外强制 DCO/CLA。Redis 7.4 原 RSALv2/SSPLv1、shadcn 和其他依赖的许可保持各自归属。
- runtime 打包显式保留根 LICENSE、第三方说明和两份原 shadcn 许可；打包行为测试通过。四张实际运行镜像已逐项检查分发声明；cache target 使用原 Redis 用户，保留原许可，不以根 MIT 重新授权。
- PB-10/A-08/T10/T11/T12 已反映用户延期完整跨实例恢复的决定；容器持久化仍必需，恢复未执行的事实保留。
- 13 个可分发包均实际执行 `pnpm pack`，逐个读取 tar 内 `package/LICENSE` 与根文本逐字节比较通过；临时证据 `mosaic-license-packs-7adwvyuz/verification.json`。`pnpm check:docs`、`git diff --check` 通过。

## 秘密检查

Gitleaks 8.30.1 官方二进制校验 checksum 后执行；报告全部脱敏，不保存 secret/match 原文。安全定位与分类见 [triage](secret-scan-triage.json)。

本地 `git --all` 历史命中 16 项：10 项为迁移前后相同的 curl 文档变量示例，1 项为生成测试 JWT，1 项为公开媒体 fileKey，3 项为 Portal 文档示例，1 项为历史模板中的已退役签名协议 key。当前源码不再使用该协议/配置；没有据此判定已部署的外部实例完成过轮换。

3131 个现存跟踪文件及明确列出的 6 个新源码/资料文件的当前内容扫描命中 3 项，分别是上述合成 JWT、公开 fileKey 和文档模板。扫描未覆盖本地忽略的秘密文件或用户数据库；未做历史重写或 force push。删除无调用的旧 `.env.cms.test`，保留实际本地配置和体验数据。

## 生产依赖初查

镜像清单为 Core 920 项、Portal/Admin 各 72 项。向 npm 官方 Bulk Advisory Endpoint 查询公开包版本，再用 semver 对实际版本匹配；结果见 [baseline](runtime-audit-baseline.json)。这不是整个 workspace 告警计数，也不等于每项均可由匿名用户利用。

发现需要处置的实际默认栈依赖：Next 16.1.0、sharp 0.34.5、Nest 8、TypeORM 0.2、CASL 5 等。Core 还将 Nest CLI 及构建依赖列在 production，需先修正归类。现有本地 Docker 业务验收不替代安全升级后的重建与回归。

未解决的可达风险继续阻止公网发布；不能用忽略文件或“本地通过”将 T10/T12 标完成。正式候选仍需单独结果。

## 第一批安全修复与真实回归

- Next16.3.8、sharp0.35.5、CASL6.8.1、class-validator0.14.4、直接Axios0.34.0；对Nest Axios硬编码和form-data/follow-redirects/proxy-addr做明确修复覆盖。移除CASL打印完整用户的调试日志。其他包仍有旧Axios，不声称整个Core图已安全。
- Nest CLI、类型包和构建命令工具移到devDependencies，Core实际生产闭包920→716项；Portal/Admin各73项。实际版本匹配见[更新清单](runtime-audit-updated.json)，两张Next应用没有匹配到npm建议，Core仍需继续处置。
- Node22.23.3及独立Redis7.4.11缓存target，构建时更新Alpine系统包。旧Core系统包扫描71命中，更新后四张镜像均0命中，范围仅OS包，见[扫描结果](os-audit-updated.json)。第一次构建在gcc解压校验失败；没有关闭校验，更新基础镜像后重建通过。
- Core生产构建通过；Core显式unit配置实际运行123套件/948测试通过，Portal21套件/219测试通过，Admin30测试与typecheck通过。不替代API全库tsc或公网候选验收。
- `mosaic-acceptance-9900ffed-{core,portal,admin,cache}:local`实际空卷production安装16项通过，包括非root/分发许可、真实验证码、图片与JPEG缩略图、内容/词条/身份、运行时预览地址及保留卷重建字节一致。证据见[容器结果](production-verification.json)，临时原件`mosaic-container-nTwUDv/install-eFkUkI/verification.json`。
- 四张镜像实际解包并Gitleaks扫描，安全定位见[镜像分类](image-secret-triage.json)。Core为公开fileKey；Next为框架构建生成的服务器密钥和文档curl模板。两个应用Server Actions均为0，框架密钥值未进入static资产；没有把这些实际服务器密钥描述为普通非秘密，也不将其值写入本记录。

## 外部交付条件

仓库仍 private；没有改变仓库可见性、发布标签/Release 或推送公开镜像。公开域名、HTTPS 目标、维护者的私密安全报告渠道尚未核实，不提供虚构链接或邮箱。

## 第二批依赖与分片权限

Core的旧分片入口发现匿名消息到达处理器，已用[独立变更](../archive/2026-10-15-public-build-chunk-upload-security/verification.md)修复；实际Socket/HTTP9项和更新后production16项通过。当前依赖匹配继续保留Core旧框架、可选云/邮件/导入/恢复等风险，未全局放行。全量124套件962测试通过，单次OTP404及其未确认根因的事实保留在分片验收中。

## 第三批运行库与旧导入接口（2026-10-16）

- Jwt适配器10.2/内部jsonwebtoken9与HS256白名单；Nodemailer10.1.1禁用文件/URL内容读取；Sentry10.27默认PII关闭；更新代理、短ID、OpenTelemetry core和MySQL驱动。
- 云图片缩略图改用现有sharp，实际PNG→JPEG默认/自定义尺寸、非法尺寸/内容测试通过；移除Jimp和无调用的split-chunk-merge。JPEG行为测试也推动Jest27使用Node解析当前平台的原生包exports，不在产品实现里增加测试兼容分支。
- 旧批量导入修正MIME反向判断、校验文件头/5MiB/100行、复用创建DTO、修正联系字段查重、绑定当前repository事务；不再采用共享初始密码。实际XLS和XLSX在完整迁移的独立SQLite中导入并验证安全响应、非法/重复数据原子拒绝。
- Core生产构建通过；全量127套件972测试通过；数据库配置30测试通过，MySQL对象值格式化只作为本地驱动行为验证，没有连接或宣称验证MySQL服务。内存邮件传输验证收件人/正文及文件/URL访问拒绝，没有外发邮件。
- [真实HTTP/Socket12项](runtime-http-verification.json)通过，额外验证同一管理员签名器签发的HS512身份被HTTP/WS拒绝、结构化伪装ID不作为ORM选项、匿名及文件写权限不能导入账号。
- 镜像安装曾在1701/1702停留超过8分钟，Docker可直接下载官方SheetJS包，原构建随后完成，未关闭校验或替换为未知来源。后续1071f0db四镜像production16项通过，见[当前容器结果](production-verification-latest.json)。

## 分发声明与适用范围核对

实际镜像确认Next standalone不保留原始包声明，现按实际清单从同版安装包收集原许可/版权文本和元数据；无独立许可文件的包保留原README。Redis7.4.11原协议与来源SHA256同镜像分发。SheetJS官方版本包额外固定SHA512，构建排除OpenSpec/架构图等开发资料。清理无调用的csurf、exceljs和旧手工URL测试脚本，不删除用户存储。

[当前风险核对](runtime-risk-review.json)完整保留版本命中、适用条件及后续边界；不使用忽略列表归零。默认Linux arm64/SQLite/local/Redis组合的源码路径与实际负向请求已核对，旧框架整体升级、可选云/数据库追踪组合继续单独管理。公开私密报告渠道、实际HTTPS目标与最终同版候选仍未验证。

## 当前交付检查结论

最终镜像前缀mosaic-acceptance-ca19e098，构建源0d511bc，适用范围不变。清理后的Core运行包533项（最初920项），Portal/Admin各73项；两张Next应用无npm版本建议匹配。Core剩余15包24项真实版本匹配及当前调用/可选配置边界保留在风险记录，不称全仓漏洞归零。

- [最终production结果](production-verification-latest.json)：16项全部通过，覆盖许可证/非root/空卷Setup、正常验证码、真实媒体与缩略图、实际SDK/SSR/身份、预览运行地址、保留卷重建及原图SHA256一致。
- [当前系统库扫描](os-audit-current.json)：四张镜像均0命中，仅说明该次OS包范围。
- [当前镜像秘密分类](image-secret-triage-current.json)：Core/cache无命中；Next仅构建生成的服务器字段和文档模板，实际核对无Server Actions，值未进入static资产。
- [当前源码扫描](source-scan-current.json)：3183个跟踪文件，6项均为构建源文件SHA256、合成JWT及文档模板。本地全部Git引用复扫20项，新增4项为同类源文件SHA256；原16项分类仍保留。未执行远端历史重写或凭据值输出。
- Core127套件972测试、数据库配置30测试、真实HTTP/Socket12项、Portal219测试、Admin30测试及类型检查通过；声明打包3项、check:licenses、check:docs和严格spec检查通过。清理后源码构建与production16项再次通过。API全库tsc、外部云投递、完整恢复和公网同版候选不在这些结果中。

T10内部适用核对已完成，尚需维护者确定/验证公开私密报告渠道。仓库仍private，没有公开Release/镜像、没有当前公网域名/TLS验收；不归档主变更、不将T11/T12标完成。
