# Tasks: Mosaic Shell 正式实施

需求见[提案](proposal.md)和[specs](specs)，决策见[设计](design.md)，顺序/范围/验收矩阵见[实施计划](implementation-plan.md)。原型仅为[设计验证](prototype-review.md)，不计产品交付。P1–P5实现与阶段验收已完成，P6尚未完成；Notes证据见[P5验收](verification-p5.md)；原15个大任务细化为以下36项。

阶段按P1→P6验收后推进。每项附自身验证，阶段出口补充跨模块闭环；勾选只表示有实际证据的正式任务完成。

## 1. P1：最小应用消费真实词条

- [x] 1.1 定义结构化http/storage/宿主和factory契约，解耦领域SDK对具体HTTP class及默认构造的依赖；同步调用方及现有显式Auth接线，相关类型/SDK/认证回归通过。
- [x] 1.2 建立独立Shell工程、browser/node MF runtime和最小宿主；真实manifest/remoteEntry/chunk可请求，无官网/UI/Auth也能启动。
- [x] 1.3 实现映射/加载/factory/实例复用和释放；验证错误导出、不可达、有界加载、取消/废弃、503恢复显式重试及无隐式后备，无版本/依赖图逻辑。
- [x] 1.4 交付可替换、可不选的http/storage MF；验证无固定Auth刷新/默认写重放、0/false/空串/TTL、公共/用户/应用范围及不可用错误。
- [x] 1.5 将真实I18nSDK封装分端MF，保留load(namespace, locale)/t/clearCache；从独立临时Core读真实中英词条，信封/语言校验及TTL/清缓存通过。
- [x] 1.6 交付React预加载/Hook/重试/可扩展类型，真实Next最小production宿主验证Node MF原始HTML与客户端接续；就绪组件同步取SDK，无远程RSC前提。
- [x] 1.7 完成A01–A04：后台修改临时namespace→SSR/CSR回读新值、快速切换不串语言、无storage/Auth组合可用；记录命令/请求/截图/限制后提交P1。

## 2. P2：后台登记与替换能力

- [x] 2.1 实现独立MF模块/应用配置模型及TypeORM迁移；SQLite/MySQL验证唯一性、引用、原子保存、删除冲突和重启持久化，不建立版本/发布模型。
- [x] 2.2 实现管理CRUD和公开/Node bootstrap；复用service权限，Node校验服务身份、显式shell-config:read grant及owner，越权/错误target/停用/私有字段隔离通过。
- [x] 2.3 将P1显式接线切至正式bootstrap并移除临时并行回退；验证browser刷新/Node启动生效、SSR同批安全browser投影、保存不热换已有实例。
- [x] 2.4 在服务工作区增加MF列表/编辑与应用映射区，使用中英/官方shadcn；验证读写权限、失败保留输入、防重复提交及保存/加载/健康状态分开。
- [x] 2.5 后台实际完成默认→自定义MF和新增业务能力，两应用选择不同实现；刷新/重启后原业务生效、Shell不重建，错误后改回可恢复。
- [x] 2.6 完成A05–A06：匿名/只读/他应用服务拒绝、停用/引用删除、配置重启回读；记录后台/API/运行证据后提交P2。

## 3. P3：真实认证与用户生命周期

- [x] 3.1 复用AuthClient/ServerAuthClient与契约构建browser/node MF，AuthUI接收选定实例；真实平台登录/资料的定向测试通过，无默认Auth副本。
- [x] 3.2 接入现有身份失效订阅，身份变化结束旧Shell/SDK并清当前应用旧用户缓存；同用户重启/续期及公共偏好保留，取消订阅/旧结果废弃通过。
- [x] 3.3 明确可选Auth transport与SSR可写响应Cookie交接；公开SSR无凭据、双用户/匿名隔离、续期/退出拒绝及写操作不隐式重复通过。
- [x] 3.4 实现部署明确选择的Node MF Provider进入当前Registry；导出/contract suite/允许范围通过，Connection/MF字段不能触发未部署Auth代码下载。
- [x] 3.5 受控本地MF测试Driver执行真实Core事务/Session，验证过期/重放/非法输出/来源停用；明确上游证明夹具，不冒充真实云供应商验收。
- [x] 3.6 完成A07–A08：真实登录→SSR身份→续期→双标签页退出重校验→后端拒绝；双用户/缓存/实例范围通过，记录证据后提交P3。

## 4. P4：参考站点与Portal职责迁移

- [x] 4.1 按源码表建立独立参考站点/Portal服务端入口，保留Shell独立宿主；分别构建启动，证明不只是重命名旧Next工程，分层不强制新增进程。
- [x] 4.2 封装并迁移站点配置/文章MF与页面SSR，公开无身份且不跨请求复用已完成内容；后台发布/撤下/缺译文与404/503语义保持。
- [x] 4.3 迁移双语文档/目录/搜索和SDK SSR/CSR示例，使用正式Shell及真实词条契约；导航/搜索、示例编译/读取通过。
- [x] 4.4 保留媒体上传后公开访问/文章引用，验证真实字节/MIME/匿名读取及私有/未发布拒绝；仅封装有实际消费者的共享媒体能力。
- [x] 4.5 拆分proxy/同源API，Portal保留二进制/流/响应头/Cookie/Zone，站点维护URL/语言；代理、刷新/深链回归通过。
- [x] 4.6 验证真实Next SSR/水合/SEO/语言、同批投影、可选MF失败保留正文、个人中心登录/退出；删除所迁移旧装配委托并同步调用方。
- [x] 4.7 完成A09：后台品牌/词条/文章/图片→站点展示，首页/博客/预览/文档/搜索/媒体/身份逐项截图与原始HTML验收后提交P4。

## 5. P5：Zone中的真实用户业务

- [x] 5.1 改造Notes前端消费Shell并暴露业务自有MF SDK；登记后按统一能力名调用，无Shell领域分支或共享Core Entity。
- [x] 5.2 保留Notes自有数据/迁移和后端可信身份，验证双用户/匿名CRUD归属、业务/平台独立重启持久化，指定他人身份不能越权。
- [x] 5.3 经Zone/Gateway验证深链/查询/刷新/资源/返回/登录回跳/续期/停用；新增路由不逐条登记，旧页面/API不能绕过停用。
- [x] 5.4 完成A10：创建→读→改→删、第二用户拒绝/重启回读；记录自建数据/进程清理影响后提交P5，不勾选T17仓库外验收。

## 6. P6：部署、文档与最终交付

- [ ] 6.1 更新Docker/Compose/Zeabur构建及分端MF交付，默认无Redis、不加必需制品服务；验证公开browser/chunk、内部Node入口、容器网络和公开投影隔离。
- [ ] 6.2 临时空卷production完成Setup自设账号→真实登录→后台配置/发布/媒体/词条→C端/Notes；记录端口/域名/HTTPS-origin与实测CPU/存储组合。
- [ ] 6.3 保留卷重建同候选，核对内容/图片字节/词条/认证/映射/用户数据；私有/草稿/越权/停用仍拒绝，完成A11。
- [ ] 6.4 按实际接口更新SDK/API/应用文档、示例及开发Skill，移除已迁移旧入口和虚假发布说明；示例编译/实际调用通过，T17保持独立。
- [ ] 6.5 执行受影响测试/构建、check:sdk-usage、check:legacy-client-auth、check:admin-ui、check:perm-codes、check:perm-sync、check:ports、check:packages、check:docs、OpenSpec严格校验及git diff --check；既有失败说明，不宣称未执行全库通过。
- [ ] 6.6 完成A12同commit/镜像/环境/步骤/限制证据，核对阶段出口；真实完成后同步正式spec、主需求状态/索引再归档，保留延期事实。
