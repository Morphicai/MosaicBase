# Tasks

## 1. 接入基线与独立缺陷

- [x] 1.1 导出菜单、域名、实例、权限、版本和回滚清单。核对裸路径调用、旧回跳、现存 /_apps 及保留 scope，列出阻塞项与所有者。
- [x] 1.2 修复 MosaicClient 存储区与假值读取。验证会话刷新、独立新会话、跨应用清理和历史误存数据隔离。
- [x] 1.3 注册、声明审批、试配及 Gateway 共用保留词判断。覆盖八项差异、主域资源、映射域资源和私有协议路径。
- [x] 1.4 将 Commerce 入口预留、实例保存与启用拆成可恢复操作，故障注入覆盖重试、并发、修订冲突及共享入口保护。验证四种单项权限和无权用户。

## 2. 入口目录与宿主上下文

- [x] 2.1 扩展声明和审批，校验站点入口名、安装实例归属、隐藏路径分配、资源声明、主域可见性与删除重建。验证纯 API 应用无需页面。
- [x] 2.2 扩展现有页面目录与试配，支持受控内部路径和具名目标。覆盖两个店铺、首选移动、深链遮蔽、停用、公开根抢占和同名新实例。
- [x] 2.3 为默认站、主域页面、映射域、SSR 与浏览器宿主提供可信挂载上下文，验证并发请求与文档隔离。
- [x] 2.4 增加明确分代的 site-links 请求及协议解析。保留旧请求语义。测试协议注入、非法编码、歧义路径、查询与片段、批量顺序、去重和失败关闭。

## 3. 独立切换导航契约

- [x] 3.1 升级导航契约 major，保留本阶段 MF 名。统一 MosaicLink、普通 JS 和 SSR，验证真实 href、右键新开和 Node 不跳转。
- [x] 3.2 在 Admin 与 MCP 统一保存稳定入口及后缀，演练旧菜单转换。验证未绑定字面链接、失效项保留、非法复制、修订冲突和空菜单。
- [x] 3.3 迁移共享 Header、Footer、默认站、Blog、Shop、Notes 及示例调用。验证 Logo、应用内根、独立域与嵌套挂载，普通 HTML 和回调不被改写。
- [x] 3.4 验证新旧文档并存和导航独立回滚。在共享 Dev 记录首选入口、跨域登录及购物深链结果，按实际切换更新导航指南。

- [x] 3.5 收口动态挂载与菜单归属。旧文档遇到目标前缀变更时返回不可用。旧菜单无入口 ID 时保留原记录，核对后显式重绑。
- [x] 3.6 统一导航 major 的启动说明与 MosaicLink 回滚语义，清理 Shop、Blog、Notes 对未解析链接的路径回退。验证映射域 Notes 按已批准的站点身份与私有 API 规则访问。
- [x] 3.7 在共享 Dev 使用菜单 revision 做显式重绑，复查主站和映射域链接、匿名登录入口、新旧投影与恢复步骤。

## 4. 单独迁移官方 MF

- [x] 4.1 从注册契约生成或校验四个官方发布方、十二个能力及适用端。对齐构建、CLI、类型、加载器、宿主选项、HTTP 策略、文档及消费示例。
- [x] 4.2 准备配套不可变制品、注册记录和版本化启动投影。验证第三方无法抢注、未安装 Commerce 可启动、SDK 仍按需加载。
- [x] 4.3 在隔离环境演练注册表切换与回滚。覆盖 SSR 与浏览器的配套投影、旧 Shop 和 Checkout 延迟启动、受控刷新与禁止重复提交。
- [x] 4.4 在共享 Dev 复验整组切换和回滚。根据已经部署的消费者与静态制品使用情况确定旧投影退出时间。

## 5. 官方应用与运行状态

- [x] 5.1 Blog 按 V2 迁移页面及静态资源。验证安装选择、分类、语言、内容、登录、重启、停用和既有业务路径保护。
- [x] 5.2 Commerce 用 V2 声明固定能力，分离实例入口、签名 scope 与公开交易回跳。验证仅交易、独立收银台、多店铺和在途会话。
- [x] 5.3 在隔离环境让 A 转为仅子域，B 取得主站 /shop，验证 A 的资源、登录、订单、订阅、付款返回及失效不串站。演练转交前回退与转交后所有者保护。
- [x] 5.4 汇总应用实际状态、权限、SDK、健康与卸载影响。用 Notes 与 Mock 验证独立审批、撤权和重启不误启用。沿用未受影响的已验收证据。
- [x] 5.5 更新实际接入指南、索引、迁移与回滚说明。运行文档和 OpenSpec 严格校验，确认验收与范围后再同步归档。

## 验收记录

- 本地已验证页面审批和隐藏路径、API-only 声明、主域与映射域挂载、具名深链归属、菜单修订和 Commerce 开通恢复。
- 浏览器隔离环境已验证 Shop、Checkout 随文档固定 Browser 投影。切换 Shell 导航契约后，旧文档仍可读取订单链接。回滚后，新文档固定的投影仍可用。投影缺失时由用户刷新，恢复期间创建订单、确认和支付调用均为零。
- 共享 Dev 发布前导出菜单内容及 revision，记录当前 Shell 发行和 Commerce 静态资源。实际验收包含 Header 和 Footer 的主站链接、首选多域、登录恢复和订单深链。独立回滚时保持过渡版 Core。若需要切换 Order 镜像，先确认旧文档引用的 hashed assets 仍可访问。

### 2026-12-30 共享 Dev 导航发布

- `f0e8974f` 的 Core、Portal、Admin、Default Site、Blog 和 Order 服务已更新并通过健康检查。发布前在部署宿主保存并校验平台库、Commerce 库和菜单备份，当时菜单为 revision 3。首次失败由 macOS 打包引入的 `._*` 文件触发 MF 制品校验，已回滚。清理制品后先在无网络容器验证官方 MF 导入，再重新发布成功。
- 新 Shop 文档固定使用 registry revision 11 的导航 major 2。发布前挂起的旧 Shop 页面在新镜像上仍能加载原静态文件，通过无参数投影使用 major 1，订单链接可用。
- 浏览器验证了主站菜单直达 Shop 首选子域、真实链接新开标签、Shop 的 Header 与 Footer 返回主站、Shop `/orders` 和 Blog 文章深链。匿名 Shop 发起登录时携带 `/orders` 并进入主站认证。沿用已通过的真实买家登录回跳验收，本轮未重复支付、退款或填入账号。 [跨域登录既有验收](../2026-12-27-implement-portal-site-navigation/tasks.md#shop-子站首次支付)
- 共享 Dev 继续使用原来的菜单 revision 3 和既有 Page Zone 绑定。具名入口写入、主域与子域归属和失效保护采用本地数据库集成证据。官方 Blog、Commerce 的 V2 入口迁移按 Phase 5 追踪。
- 已在保持 Core 版本的条件下单独回滚 Shell。主站和 Shop 均回到 revision 12 / major 1，主站、Blog 和 Shop 订单页可访问。随后恢复为 revision 13 / major 2。SSR 重启期间短暂返回 502，探活恢复后再继续验证。

### Phase 3 收尾回归

- 本地 HTTP 和 SQLite 验证挂载目标调整后旧上下文失效，新上下文可用。旧 zoneKey 菜单的待核对状态会保留，同名新入口和无关菜单编辑均不会接管旧绑定。Admin 可为未命名页面显式绑定入口 ID。
- 本地验证仅在浏览器显式读取选中版本时使用新版投影，旧文档仍能启动。导航 MF 回滚时，新版 MosaicLink 的 SSR 和浏览器都沿用 V2 目标语义。
- Shop 子域在导航接口不可用时将品牌显示为普通文本。Notes 用本地浏览器验证根与嵌套映射下的登录入口和回跳参数，使用受控会话接口替身。真实站点身份服务的完整 Notes 登录回跳仍需单独验收。

- 共享 Dev 已运行 `dcf86a39` 的 Core、Admin、默认站、Blog 和 Order。Portal 沿用 `f0e8974f`。MCP 回读确认菜单 revision 从 3 更新为 4，Blog 和 Shop 按核对过的入口 ID 重绑，保持原菜单顺序、名称、翻译和公开地址。
- 隔离浏览器验证主站菜单直达 Shop、在新标签打开、页头页脚回主站、订单深链、匿名登录入口携带原路径，以及 Blog 文章深链。主站、Shop 和 Blog 在 registry revision 13 同时提供旧版和新版投影。上一版 Shop 静态资源仍可加载。旧 V2 挂载上下文返回不可用，刷新后订单链接恢复。
- 发布前验证平台库和菜单备份的校验和。发布后只读确认菜单 revision、内容和路由归属符合恢复前提。导航 MF 独立回滚沿用前次实际演练，本次未回切 Core 或修改配置测试域名。

### Phase 4 官方 MF 隔离验收

- 统一目录覆盖四个官方发布方、12 个 Browser 能力和 10 个 Node 能力。构建并检查两代共 14 份实际目标制品。独立 Edge 页面与 Node 进程均验证了旧版、新版及保留旧制品的加载。
- 编译后的 Core CLI 在独立 SQLite 中将四个官方发布方在 revision 1 → 2 → 3 整组切换、回滚。校验旧修订拒绝、故障事务回滚、缺少或损坏制品拒绝、重启保留选择、第三方启停以及 Node 访问权限。
- `node scripts/mf-registry-acceptance.mjs --official-cutover` 启动实际 Core、Portal、Blog 和生产构建的默认站。未安装 Commerce 时同样通过。验证新旧 SSR 页面使用配套投影，默认站水合后不跳页切换语言，旧页越过切换、新页越过回滚后延迟加载对应 Auth 制品。
- Shop 浏览器套件七项通过。Shop 和 Checkout 在命名切换及回切时使用各自 HTML 固定的投影。投影缺失或混用两代名称时由用户手动刷新，创建订单、确认、支付三个计数均为零。
### Phase 4 官方 MF 共享 Dev 验收

- 共享 Dev 部署源提交 `ea95cd2b`。更新前验证平台数据库备份和注册表 revision 13 快照的校验和。候选镜像沿用上一版的静态资源。离线装载检查发现叠层构建缺少 Shell 的工作区依赖链接，补齐候选镜像链接并复验通过后才更新容器。
- 四个官方发布方通过带 revision 检查的整组选择完成旧命名（13）→ `mosaic.*`（14）→ 旧命名（15）→ `mosaic.*`（16）。回滚沿用新版 Core，重启缓存投影的 Portal、默认站和 Blog。逐次回读确认第三方发行选择一致。当前六个候选容器均健康。
- 主站、Shop、Blog 三个域的无参、format 2 和 format 3 投影均通过。当前应用继续使用导航 major 2，无参请求仍可取得导航 major 1 的兼容投影。主站和 Blog 的 SSR 跟随当前选择。Edge 验证了切换前的旧 Shop 页面和回切前的新版 Shop 页面都能加载各自固定的 Shell，订单页均正常显示登录入口，未观测到交易写请求。
- 共享 Dev 验证了 Checkout 页面、旧 Vite 入口、Shell 和 Buyer manifest 仍可访问。有效收银台会话的 Buyer 启动及刷新不重复写入由隔离环境验收覆盖。
- 旧投影和对应静态制品至少保留到 Phase 5 迁移验收结束。待在线宿主均已升级、发布前页面的有效期结束，并依据实际访问确认旧入口可以退役后，再单独安排下线。

### Phase 5.1 Blog V2 隔离验收

- Blog 的页面、可选栏目、语言兼容页和静态资源统一通过 V2 发现与审批。安装器重复执行保留入口 ID、已批准名称、分类、选配和停用状态。单镜像对新安装走同一审批，既有目录由操作员按原部署配置迁移。
- 使用实际 Core、Portal、生产 Blog 和 Admin，验证从老记录迁移、幂等重跑、分类隔离、栏目选择、CMS 发布、授权预览、浏览器同页切换语言、后台菜单与 sitemap、静态资源入口不进入 sitemap、保留旧静态资源、停用与 Core 重启后恢复。
- 已发布的无身份域随目录事务更新挂载。独立域下验证列表、文章深链、canonical、显式资源和隐藏路径公网拒绝。主站 `/blog` 被另一应用占用后，主站继续返回该应用，官方 Blog 仍在独立域提供内容，冲突时拒绝恢复旧公开路径。释放冲突后重新批准主站路径成功。
- 隔离 HTTPS 浏览器中，已登记域从主站认证返回原文章、查询和锚点，会话与账号菜单正常。未登记域可阅读和切换语言，页头没有登录入口。已有身份的域拒绝目录改绑并保留原页面与会话，管理员可按 Blog 指南重新审批身份。
- 验收命令为 `MOSAIC_ADMIN_ARTIFACT=.next MOSAIC_EDGE_CHANNEL=1 node scripts/content-blog-acceptance.mjs` 和 `MOSAIC_SITE_LOGIN_BLOG=true node scripts/site-login-acceptance.mjs`。结果取自隔离环境。

### Phase 5.1 Blog V2 共享 Dev 复验

- `29a01b83` 已推送并用于构建共享 Dev 的 Core、Portal、默认站与 Blog。更新前校验了平台库备份和 Blog 目录、域配置及菜单快照。候选沿用上一版静态资源与 MF 制品。
- Core 通过 V2 声明完成就地审批。服务、页面和资源仍为 ID 6、8、7。主站保留 `/blog`，子域仍为首选，域配置 revision 由 12 升至 13。既有挂载、别名和菜单 revision 4 通过回读。MF 保持 `mosaic` revision 16，导航使用 major 2。
- Edge 实测主站菜单直达 Blog 子域、列表进入已发布文章、同页切换中文。HTTP 复验主站文章、子域文章、旧 `/blog/:id` 地址跳转、canonical、旧哈希资源及 sitemap。管理后台健康与 Shop、收银台测试来源域订单页探活通过。共享 Blog 域未登记站点身份，HTTPS 登录回跳采用上一轮隔离环境证据。
- 暖机探活通过后，运维脚本的 PostgreSQL 元数据初始化曾触发回退。第二次回退时旧 Core、Portal 镜像标签已不可用，两者继续运行健康的候选版本。后续先校验快照，再继续更新。继承镜像的旧应用声明 schema 已补齐，并通过离线解析实际 V2 声明后才做审批。

### Phase 5.2 Commerce V2 隔离验收

- 固定声明经 V2 审批提供 Admin 工作台、公开 API、内部 API、四项入口权限及平台 grant 请求。现有 `order-service` 保留服务 ID。等价纳管保留运行修订号和既有站点身份。会导致获批身份失效的授权变更返回 409，原配置保持生效。
- 新开通的店铺和收银台使用独立签名 scope。店铺按实例分发，收银台按获批公开挂载和原会话地址打开。仅交易应用可走 Checkout API，固定声明审批不创建店铺或收银台页面。
- `node packages/order-service/scripts/verify-unified-v2-acceptance.mjs` 用本地 Core、Portal、Order Service、Mock 与 Edge 验证仅交易、独立收银台、两店并存、站点会话和在途结账跨 V2 审批。既有付款按原 Payment ID 完成，已付单均只有一笔成功付款。主站 `/shop` 移交及回退见 5.3 的验收记录。

### Phase 5.3 Commerce 主站路径移交隔离验收

- 运行 `node packages/order-service/scripts/verify-unified-v2-acceptance.mjs --path-handoff`。实际 Core、Portal、Order Service、SQLite、Mock 和 Edge 通过隔离 HTTPS 联调。Commerce 的固定能力先按 V2 审批，再开始店铺移交。
- 预检从隔离 Order 数据库只读核对应用回单模板、支付连接恢复路径和未完成的结账。旧 `/shop` 依赖阻止移交。原在途付款以同一 Payment ID 在主站结清，随后清理旧模板和支付连接的恢复路径。
- A 保留原入口 ID、`shop` 签名 scope 和具名入口，改为 `mapped-only`，逻辑根为 `/_apps/order-service/shop`。已有域身份时移交事务被拒，显式撤销后迁移，按新挂载重新审批。B 接管后，A 的具名链接和绑定菜单仍指向独立域，主站与独立域直访隐藏根均返回 404。
- Edge 加载了 A 独立域的显式 JS 和 CSS 资源。跨站登录返回原订单，浏览器读取到迁移前的已付订单和有效订阅。迁移后从 A 发起的 Mock 付款在主站收银台完成，返回 A 独立域的订单页。两笔核对订单均只有一笔成功付款。
- B 接管前恢复 `/shop` 成功。过期的目录版本、B 的精确订单深链和整段 `/shop/*` 均阻止旧入口恢复。A 停用后域名访问返回 503，具名链接和菜单项隐藏。订单深链在域内被其他挂载遮蔽时，具名链接返回空，其他未遮蔽链接仍可解析。两种情况下主站继续由 B 提供。Core 同时拒绝把 A 在旧店铺路径下的回单模板重新绑定给 B。
- 目录移交与回退通过隔离夹具调用现有事务原语，域身份、交易配置和买家流程走实际接口。验收范围为本地 HTTPS 与 Mock。共享 Dev 和真实支付供应商的恢复流程仍待单独复验。

### Phase 5.4 服务管理工作台隔离验收

- 服务详情基于目录、域配置、探针、部署证明和 MF 注册表展示实际开放范围。按安装实例区分平台固定服务、默认站点、独立登记与部署托管应用，列出声明与生效修订、页面和域挂载、API、管理入口模式、权限与健康状态。
- `sdkRequirements` 记录声明的能力、运行环境和契约主版本。发布、选中、Node SDK 凭据和消费者加载分别显示，当前加载状态为未观测。需求元数据变化不改动集成审批指纹。
- 停用页面保留其余入口的配置。恢复应用保留页面自己的开关。旧版全停曾写入的页面关闭状态按保存值保留，可用「恢复页面」逐应用重新开放。卸载预览列出声明子条目、直接目录与 Gateway 引用和域挂载，并提示部署或启动可补建的登记，以及需独立核对的身份与授权。
- `MOSAIC_ACCEPTANCE_PHASE=app node packages/mosaic-admin/scripts/foundation-acceptance.mjs` 在隔离 Core、Admin、Portal、SQLite 和 Edge 验证 Notes 页面暂停、独立 API 和管理入口、原笔记数据保留、Core 重启及应用恢复、卸载预览。真实 Commerce Mock 验证 API-only 接入、健康探针、权限变更、MF 已发布未选中、Node SDK 凭据撤销和重启后的回读。
- 同一验收以 `MOSAIC_ACCEPTANCE_APP_MANAGED=true` 运行托管 Notes。显式批准后工作台显示 ESMApp，部署证明到期后显示实际 iframe 模式及已保存的审批。撤销审批后原笔记深链仍可用。同源 release 的 A → B → A 切换保留旧页面资产和 API。

### Phase 5.5 文档对齐与最终验收

- 对齐 [SDK](../../../../docs/SDK.md)、[应用接入](../../../../docs/APPLICATIONS.md)、[MF 注册表](../../../../docs/MF_REGISTRY.md)、[应用入口与迁移](../../../../docs/public-build/MOSAIC_APPLICATION_ENTRIES.md) 与 [架构索引](../../../../ARCHITECTURE.md)。[多域名最终报告](../../../../docs/public-build/PORTAL_MULTI_DOMAIN_FINAL_REPORT.html) 分别列出共享 Dev 实测、隔离验收和待在对应环境验证的场景。
- 隔离环境复跑 `node scripts/mf-registry-acceptance.mjs --official-cutover`、`MOSAIC_ADMIN_ARTIFACT=.next MOSAIC_EDGE_CHANNEL=1 node scripts/content-blog-acceptance.mjs`、`MOSAIC_SITE_LOGIN_BLOG=true node scripts/site-login-acceptance.mjs`，验证官方 MF 切换回滚、Blog V2 审批与跨站身份。
- 隔离环境复跑 `node packages/order-service/scripts/verify-unified-v2-acceptance.mjs` 及同一脚本的 `--path-handoff` 场景，验证 Commerce V2 审批和在途会话、释放主站路径、独立域付款及回退所有者保护。支付由 Mock 提供。
- 工作台复验通过，命令为 `MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PHASE=app node packages/mosaic-admin/scripts/foundation-acceptance.mjs`。Core 主动重启期间工作台操作状态短暂返回 503，恢复后回读通过。沿用同一代码的 5.4 托管 Notes ESMApp 批准、回退和撤权证据。
- 复核 Core 域名、应用审批、工作台和 Commerce 授权测试（66 项）、Admin 测试（153 项）、应用协议测试（6 项）、文档引用检查及 OpenSpec 严格校验。共享 Dev 仍沿用 Phase 3、4 和 5.1 的已记录证据。文档与最终隔离验收已完成。最终验收范围已确认，15 份增量规范已同步至主规范，随变更归档。
