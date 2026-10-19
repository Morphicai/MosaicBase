# T17 外部应用交付验收

本变更的11项任务已完成。实际交付为本地开发kit、仓库外业务应用与独立SDK包、第二个Next消费者，以及可复现的独立容器业务流程。没有发布公共npm/镜像，也没有部署到用户服务器。

## 来源与范围

| 内容 | 实际来源与环境 |
| --- | --- |
| Core / Portal / Admin正式镜像 | `9254b18`，正式Dockerfile、无源码补丁；镜像ID见生产报告 |
| kit与生成应用 | `4c3a3bb`，选定来源无未提交修改；9个内部包SHA见制品报告 |
| 生产验收脚本 | 启动时记录实际文件SHA，已与当前脚本内容核对；随后提交其最终恢复检查 |
| 平台与业务数据 | 全新独立Compose与命名卷，SQLite、本地媒体、数据库认证状态，无Redis |
| 外部消费者 | 独立Next16.3.8 / React19.2.3，Node镜像22.23.3-alpine；SDK编译TS5.8.3，Next消费者TS6.0.3 |
| 访问形态 | Linux arm64，两个本地HTTPS入口、自建证书；子应用端口不向宿主发布，Node MF只走私网 |

当前指南和站点双语开发文档同步了kit用法，另通过文档内容与引用检查；上述基础镜像内的文档读取也通过。各部分来源分别记录，不用后续文档提交代替运行证据。

## 实际检查

| 检查 | 结果 |
| --- | --- |
| 真实kit打包、外部安装、严格声明与原生Node入口、业务生成/自有模型/SDK打包、第二Next生产构建 | 8组通过；[制品报告](evidence/kit-generator-verification.json) |
| 生成器目标保护、非法标识、制品篡改/未构建拒绝及包闭包声明 | 7项通过 |
| 自有SQLite模型、发布/私有隔离与安装端点边界 | 6项通过，包含真正子进程/HTTP安装检查 |
| Gateway与服务治理，包括内部身份不泄漏、拒绝重定向和Core/Portal正确探测 | 19套件232项通过 |
| 双语文档内容、真实路由、搜索及语言/锚点 | 4项通过 |
| 正式平台与外部镜像的真实业务/权限/SSR/CSR/失败恢复/更新停用/整套重建 | 39组通过；[生产报告](evidence/production-verification.json) |

独立业务和第二消费者均从仓库外目录安装自己复制的tarball，生成自己的锁；没有平台源码/node_modules挂载或workspace引用。镜像内锁文件未被改写，直接开发工具依赖已移除，宿主与Shell解析同一个React实例。包中保留运行依赖及其已安装peer，不能把根依赖移除误称为整个物理依赖树不再包含任何构建peer。

实际操作包括：服务目录/两类入口/MF登记、私网安装、嵌入管理创建草稿/失败保留/重试/发布/删除、真实只读账号拒绝写入、用户私有CRUD和另一用户的读写/删除拒绝、公开投影不泄漏私有记录、managed i18n/site消费。

第二Next项目安装业务SDK类型，但Node与浏览器均通过Shell映射运行实际MF。12次并发SSR保持两个用户隔离，匿名页面不含私有数据。缺Node manifest及缺browser export均明确失败，修正映射、等待宿主健康并刷新后恢复，没有静态业务实例兜底。

使用独立构建的第二版领域MF改变读取投影，手动新增模块并替换映射，重启消费者后SSR/CSR都显示新行为，数据库原记录未被改写。业务停机返回上游不可用；登记停用拒绝旧页面/API/资产与管理访问，主站仍可用。最后保留所有卷重建整个Compose，业务、MF选择、平台配置、内容修订和媒体字节继续通过。验收结束已清理本轮容器、卷与网络，不读取或改写体验库、真实环境文件和既有浏览器会话。

## 截图

- [受控管理发布](evidence/external-admin-publication.png)
- [第二Next通过浏览器MF读取真实数据](evidence/external-next-mf-consumer.png)
- [手动替换MF第二版](evidence/external-next-mf-v2.png)
- [缺失export的明确错误](evidence/external-missing-export-state.png)

SSR结果以原始响应与并发请求验证；客户端建立主体范围后隐藏旧SSR快照，截图中的浏览器结果不冒充SSR验证。

## 固化的修复

| 实际缺口 | 修复与证明 |
| --- | --- |
| AuthSDK声明引用Shell但未声明真实peer；内部包和Webpack工具依赖在workspace外缺失 | 完整9包闭包、本地相对tarball与父包限定overrides、真实严格声明检查；不改写peer为机器绝对路径 |
| Next声明要求的URLPattern DOM类型在原SDK编译器中不存在 | 消费者单独固定TS6.0.3，显式Webpack类型依赖；不使用假的global声明或跳过库检查 |
| Internal Gateway声明拉取403及内部凭据可能转发给业务 | 只向Gateway/受保护Core自探测提供内部身份，Gateway移除入口凭据，基础设施请求拒绝重定向；真实HTTP与行为回归 |
| Portal内容首页跳转不能充当健康端点 | 使用既有`/api/health`，真实HTTP覆盖首页307而健康正常 |
| SSR可读但Next客户端水合失败 | 应用自己提供逐请求CSP nonce和strict-dynamic，传入请求及响应；不放宽Core全局API策略，实际CSR验证通过 |
| 选择storage却没有适配器，身份切换清理失败 | 浏览器宿主显式传入localStorage，保留app/realm/user隔离与forgetUser清理；正常身份切换和真实领域MF读取通过 |
| 私有安装只检查Origin，仍可能经过公开Gateway | 拒绝Origin或Gateway上下文/签名；私网重复安装成功，已登记公开Zone安装被拒绝 |
| 重启后立即导航落在502，测试等待了错误页面 | 等真实容器健康后注入/验证模块故障，分别验证Node修复和浏览器export修复；有限次数重试 |

## 复现

从已有依赖的源码构建，使用各命令实际打印的新目录：

```sh
node scripts/developer-kit-acceptance.mjs
node scripts/build-cms-images.mjs
node scripts/external-application-images.mjs /path/to/KIT_ARTIFACTS /path/to/build-state.json
node scripts/production-install-acceptance.mjs /path/to/EXTERNAL_BUILD_STATE
```

第一个目录包含kit、业务项目、独立SDK tarball、Next消费者及安装/构建日志。第三条使用实际平台build-state，校验冻结来源并构建三个独立镜像；也支持与不可变镜像ID一致的已有生产报告。最后一条只创建自己的临时凭据、库、入口与容器并清理它们，保留脱敏验收结果。普通开发部署按[开发kit指南](../../../../docs/DEVELOPER_KIT.md)。

## 限制与后续

- 首批kit不含platform-client，不代表公共npm/镜像发布、离线第三方依赖镜像或任意package已经分发。
- 业务SQLite参考是单进程示例；公网Zeabur、额外CPU/数据库、真实云存储和外部认证回调不由本次本地验收代替。
- 同页业务微前端、自动版本兼容/热替换与完整备份仍属另行范围。
- D修改管理员会话后，按[D任务3.3](../../admin-session-account-recovery/tasks.md)回归本例受控管理与续期；该未来回归没有被记作已执行。
- 原有权限快照扫描器对两个Controller路由重复识别的问题未在C中改动；不宣称全仓所有CI均已通过。
