# 包名与技术标识

产品名为Mosaic Base，简称Mosaic，版权主体为Morphix。自有具名子包统一使用`@mosaic-base/*`，根项目为`mosaic-base`；这是仓库与构建制品的真实包名，不表示公共npm包或scope发布权限已经验收。

## 包名

| 原包名 | 当前包名 | 源码位置 |
| --- | --- | --- |
| morphixai-cms | mosaic-base | [根清单](../package.json) |
| nest-service | @mosaic-base/core | [Core](../packages/optimus-api/package.json) |
| optimus-next | @mosaic-base/portal | [Portal](../packages/optimus-next/package.json) |
| optimus-ui | @mosaic-base/legacy-admin | [保留的旧后台](../packages/optimus-ui/package.json) |
| @optimus/后缀 | @mosaic-base/同一后缀 | 共享SDK、Provider、服务与嵌套admin-app保留后缀 |

已有的@mosaic-base/admin与@mosaic-base/notes-example沿用其名称。源码导入、workspace/file依赖、pnpm/npm锁文件、包选择器和当前文档使用新名；不提供旧scope委托包。仅type=module的旧E2E元数据不是具名workspace包。

源码目录仍按实际路径引用，例如packages/optimus-api。包名、文件路径、服务目录key和CLI命令是不同标识，不能彼此推导。安装后以新scope构建和解析，改名不升级第三方依赖，也不修改运营数据库、图片或秘密值。

```sh
pnpm check:packages
node --test scripts/check-package-names.test.mjs
pnpm --filter @mosaic-base/client-sdk build
pnpm --filter @mosaic-base/portal test
```

## 无头基座方案中的模块名称

以下名称对应[设计记录](../openspec/changes/archive/2026-10-17-headless-capability-foundation/design.md)。Mosaic Shell已具备独立工程/包及browser/Node MF运行入口，参考站点与Notes经其消费SDK；仓库外与公开交付仍单独验证。

| 模块 | 名称与技术标识 | 职责 |
| --- | --- | --- |
| 独立C端基座 | Mosaic Shell；`@mosaic-base/shell`、`packages/shell`（workspace 包已创建；公开分发未验收） | MF提供/组装、默认基础能力、统一SDK入口与应用接入；展示按需选择 |
| 服务端Web入口 | Portal Server / Web Gateway；现有`@mosaic-base/portal`沿用 | 同源API代理、Cookie交接、页面/资源分流；从当前混合Next工程分离C端职责 |
| Core内服务入口 | Core Gateway，当前为Core内部模块 | 依据服务目录解析scope/Plane/target，执行入口治理 |

Host保留为浏览器或Node的运行宿主技术术语。整体产品仍为Mosaic Base；此前保留的Morphix Shell名称不启用。具体实现与公开分发按真实制品验收，规划包名不表示已可安装。

## Optimus遗留：位置与修改方式

下面按显示文案、公开接口与运行身份区分剩余位置。当前运行使用下表中的原标识；目标名称实施时同步真实调用方与验证，不增加旧名兼容入口。

| 类别 | 当前实例与源码 | 目标与实施方式 |
| --- | --- | --- |
| 显示品牌与开发提示 | [保留的启动页](../static/loading.html)中的Optimus标题/字样；部分旧注释与示例标题 | 产品文案改Mosaic Base，紧凑场景Mosaic。与API/数据无关的显示文字可先清理；历史设计和验收保持原文 |
| CLI与本地命令 | [CLI清单](../packages/optimus-cli/package.json)中的bin optimus、[入口](../packages/optimus-cli/bin/optimus.mjs)和根optimus脚本 | 包已是@mosaic-base/cli，下一阶段把bin/根脚本/帮助/示例改mosaic，删除旧命令入口并验证真实命令解析 |
| SDK公开导出 | [业务SDK](../packages/client-sdk/src/index.ts)的OptimusClient/OptimusClientOptions/createOptimusClient；[服务端SDK](../packages/server-sdk/src/index.ts)的OptimusServerSdk/OptimusServiceClient | 改MosaicClient/MosaicClientOptions/createMosaicClient、MosaicServerSdk/MosaicServiceClient等，连同所有类型、构造方、12段文档示例和测试一起迁移；先核对重复SDK及死调用，不创建名称委托层 |
| 环境变量 | [CMS模板](../.env.cms.example)的OPTIMUS_INTERNAL_CALL_SECRET；[CLI配置](../packages/optimus-cli/src/core/target.mjs)的OPTIMUS_API_URL/OPTIMUS_CLI_*；Portal的NEXT_PUBLIC_OPTIMUS_* | 使用MOSAIC_*，浏览器变量保留NEXT_PUBLIC_。同步注入方、容器、SDK、SSR和浏览器构建；本地受保护配置另行迁移key，秘密值不变、不进入Git或日志 |
| HTTP与跨窗口协议 | [ServerSDK](../packages/server-sdk/src/index.ts)的x-optimus-*；[嵌入SDK](../packages/admin-embed/index.js)的optimus:ready/handshake/token；Gateway与代理验证 | HTTP使用x-mosaic-*，消息使用mosaic:*。宿主/子应用/签名方/验证方/代理/CORS及分发的UMD资产同步切换，复验来源、续期、停用和拒绝路径 |
| 构建与镜像名称 | 根package.json的docker:build仍含-t optimus，保留的Compose也有optimus相关命名 | 镜像名按mosaic-base统一，连同构建脚本、Compose、CI和发布说明一起修改；镜像标签、服务发现key与持久化卷名分开核对，不能因品牌改名让已有卷失联 |
| 路径与服务身份 | packages/optimus-api、optimus-next、optimus-ui、optimus-cli；[端口登记](../config/port-allocation.json)的应用key，服务目录与.well-known/optimus-manifest | 文件目录可独立改为mosaic-*，但要同步Docker COPY/WORKDIR、脚本、TS配置与文档，并核对受保护配置、SQLite/媒体路径和卷挂载，沿用原数据及密钥，避免误启动成空站。服务key/manifest路径要与登记、发现、授权、缓存和实际部署一起迁移；本轮保留现有路径/身份 |
| Cookie与浏览器/CLI状态 | [业务SDK](../packages/client-sdk/src/index.ts)的optimus:appId前缀、[AuthSDK](../packages/auth-sdk/src/browser.ts)的失效通知、[旧主题](../packages/optimus-ui/public/index.html)及CLI的.optimus-cli目录 | 新状态名用mosaic前缀。先列出哪些状态可清理、会导致哪些重新登录或偏好重置；按本项目未上线规则限定测试数据重建范围，不为旧测试会话增加回填或双读 |
| 密码学域与认证契约 | [服务签名](../packages/optimus-api/src/system/auth/service-token.service.ts)及ServerSDK的optimus-service-token-v1、optimus-internal、iss=optimus；Provider协议、证明typ与issuer | 单独按身份链处理。salt/audience/issuer参与派生、验签或身份唯一键，直接改字符串会令旧凭据或映射失效；实施前定义影响、重建范围及签发/验证同步，复验跨服务与认证场景 |
| 冻结材料与外部地址 | docs/history、OpenSpec归档、Birdview版本图、旧设计素材、现有GitHub仓库URL | 历史原名用于追溯，不按当前品牌替换。仓库、域名与registry发布涉及外部资源及访问权限，另行决定；文档继续使用真实可用来源 |

数据库表继续使用`op_*`，不因品牌改名而重命名表。Morphix与morphix-foundation是版权主体/独立技术基础的名称，不属于本次Optimus清理目标。

## 后续顺序与验收

1. 显示品牌、CLI和SDK导出：按调用链同步改名，验证CLI帮助/实际请求、SDK编译/解析、文档示例与应用消费。
2. 配置和传输协议：同步所有生产者/消费者及部署配置，跑现有认证、Gateway、嵌入、SSR/CSR回归。
3. 状态与身份命名：先定义测试数据、登录状态、派生密钥和身份映射的处理范围，再实施、验证重启与拒绝路径。不能将包名迁移验收当作身份迁移已通过。
4. 源码目录与外部分发：在技术引用稳定后核对干净构建、容器和独立消费者；公共npm、镜像、仓库/域名按[发布指南](RELEASING.md)验收。

新迭代通过独立OpenSpec定义闭环；当前进行中与延期事项见[TASKS](../TASKS.md)。包命名检查只约束包与本地依赖，不代替上述运行身份、部署和公开发布验收。

当前[包命名规范](../openspec/specs/package-namespace/spec.md)约束真实清单与调用；本轮迁移的实际检查及限制见[验收归档](../openspec/changes/archive/2026-10-16-mosaic-package-namespace/verification.md)。
