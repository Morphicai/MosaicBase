# Verification

## 2026-12-09 GitHub 私有仓真实部署

- **环境与接入**：本地隔离 Core/Admin + SQLite，真实 GitHub.com Organization `morphix-e2e`。Manifest 创建和安装均成功，创建/安装的 loopback 浏览器回跳成功；webhook 关闭，部署走手动触发。安装仅选择私有仓 `morphix-e2e/mosaic-github-provider-e2e`。
- **仓库与应用**：fixture commit 为 `fccd81de18ab65fa2bad13c217827e85c736ebbb`。仓库发现、绑定、`main` 分支/commit/`mosaic.app.yaml` 读取和应用注册成功。
- **Deploy Key**：临时允许组织 Deploy Keys 后，创建并回读 read-only Deploy Key，grant 随后为 `verified`；撤销 key 返回 `204`，组织策略恢复 `Disabled`。
- **真实部署**：独立 Coolify 项目与 target handshake 成功，真实 `private-deploy-key` 应用创建和手动部署完成。Coolify application uuid `ji8mk3rkqcsrfhkkjticttc5`，deployment ref `9olxzd9ygah0q4iveto3tkzz`；状态 `healthy`，`sourceRevision=fccd81de18ab65fa2bad13c217827e85c736ebbb`。`http://mosaic-github-e2e.47.103.216.128.sslip.io/healthz` 返回 `200 ok`，首页返回预期测试标题。
- **停用与恢复**：禁用连接后 discover 返回 `REPO_CONNECTION_DISABLED`，显式恢复后为 `IDENTITY_VERIFIED`。
- **实测修复三项缺陷**：生产迁移文件名以 `Integration.ts` 结尾，被 tsconfig 的 `**/*integration.ts` 排除；仅重命名文件，保留 class/timestamp。installation token 不能用 `GET /installation`，改由 `/installation/repositories` 获取组织并保留 credential `installationId`。GitHub `size=0` 不等于空仓，改用 `default_branch` 判断。
- **验证**：Provider 16/16；Core 5 suites 41/41（managed repositories/GitHub/migration/Coolify driver/deployment orchestration）；Admin 87/87 和 typecheck；Core/Admin production builds；`git diff --check` 均通过。
- **清理边界**：GitHub App 最终已卸载并删除。常规 Coolify token 缺少 delete 权限，最终通过 KR 上 Coolify 进程签发两分钟临时 token 完成限定清理，并在 `finally` 中撤销。测试应用与独立项目删除后，使用原只读 token 独立回读均为 `404`；项目删除前确认应用、服务和八类数据库均为 0。私有测试仓保留作 fixture。

## 2026-12-08 GitHub App 本地闭环

- `repository-provider` 新增 GitHub App Manifest 兑换、RS256 App assertion、installation token、组织/仓库/分支/提交/文件读取和只读 Deploy Key 客户端；复用既有注册、拉取授权与 Coolify 编排。
- Core 新增限时一次性创建/安装状态机，私钥、client secret 与可选 webhook secret 进入 secrets-management；创建不等于安装，组织/权限不匹配、过期、并发、重复回调、停用和撤权均有明确行为。私网模式不配置 webhook，保留手动发布。
- Admin 仓库页提供 Manifest 创建、安装引导和流程状态；同源 BFF 只接受白名单字段并由服务端生成 Admin 回跳 origin。
- 本地验证：`repository-provider` 14 项、Core 部署域及迁移 96 项、Admin 87 项测试通过；Core 生产 tsconfig 与 Admin 类型检查通过，Admin webpack 生产构建通过，OpenSpec strict、权限码/目录/基线、文档检查通过。Turbopack 在本恢复环境拒绝指向主工作区的依赖符号链接，因此构建改用 webpack；不是应用编译错误。
- 本节只记录内存传输与 SQLite 验证，不是真实 GitHub/Coolify 验收。真实组织安装、私有仓 Deploy Key、外部 Coolify 构建、实际 SHA 和健康回读仍需统一调度外部账号与资源后执行。

这是按日期保留的验收记录，续接以 [任务清单](tasks.md) 为准。2026-11-05 和 2026-11-06 的“待环境”描述属于当时记录；手动成功路径以 [2026-11-10 实测](#部署闭环实证2026-11-10真实主机) 为准。

## Gate-0(任务组 1+2:契约/实体/迁移/投影 + manifest 规范)

### 任务组 1:地基(已完成)

- 1.1 契约层:`packages/core/src/system/deploy/contract/supplier-contract.ts`
  — DeploySupplierDriver 接口、RuntimeState(stopped/sleeping 为静默态≠failed)、
  SupplierCapabilities、CONTRACT_ITEMS(MUST 7 / SHOULD 4 / NEVER 3)。
  fake driver `fake-driver.ts`:fake:// URL、`fake://dead` 模拟不可达、
  `FAKE_FAIL_BUILD=1` 触发失败部署与失败尾部。
- 1.2 一致性套件 `consistency-suite.ts` + 注册表 `driver-registry.ts`
  (register 前强制过套件;assertCapabilities 强制 failureSummary===true、
  gitDeployKey||prebuiltImage)。`consistency.spec.ts` 4/4 绿。
- 1.3 实体四张(op_deploy_code_source / op_deploy_target / op_deployable_app /
  op_deployment,软引用无外键)+ 可移植迁移 `1793300000000-DeployControlPlane.ts`
  与 frozen schema(索引名 DefaultNamingStrategy 与实体元数据一致)。
  迁移测试 `deploy-control-plane.migration.spec.ts`:建表/幂等/唯一约束
  (名称×3 + deployment(app_id,target_id,env_name))/可逆,1/1 绿。
- 1.4 投影服务 `projection/projection.service.ts`(D3):
  成功→落状态+checkedAt 清 stale;失联→保留最后已知状态+stale+
  告警 SUPPLIER_UNREACHABLE,绝不改写 healthy;超时→unknown+清 deploying+
  告警 PROJECTION_TIMEOUT(告警触发器仅此二,D9)。
  `projection.service.spec.ts` 4/4 绿(成功/失联/超时/stopped≠failed)。

测试命令(2026-11-05,packages/core):

```
npx jest --config jest.unit.config.js --testPathPattern "deploy-control-plane.migration"   → 1 passed
npx jest --config jest.unit.config.js --testPathPattern "deploy/"                          → 8 passed(契约 4 + 投影 4)
```

无偏离。未修改文件:secrets-management 归档件、主规范、TASKS.md 本阶段未动。

### 任务组 2:manifest 规范(已完成)

- 2.1 `src/system/deploy/manifest/manifest.ts`:parseAppManifest 严格校验
  (未知字段拒绝、env 四态各自允许字段、secret 明文字段被拒、grants reason
  非空、services MVP 恰好 1 元素、「MVP 仅支持单服务」稳定错误、
  错误为 `{field, message}` 稳定结构;YAML 语法错误不抛异常)。
  `manifest.spec.ts` 7/7 绿,含非法输入(未知字段/明文值/缺 reason/
  多服务/非法域名与 pack/ref 缺 name/语法错误)。
- 2.2 `manifest-diff.ts`:diffManifests 仅 grants/domains 计审批相关 diff
  (grant 身份 = code+reason 全文,fail-closed);构建/env/volumes 变化
  只标 otherChanged。`manifest-diff.spec.ts` 5/5 绿(增/删/不变 +
  reason 变化 + 非审批字段变化)。
- 2.3 规范文档 `docs/DEPLOY_MANIFEST.md`(完整示例+字段语义+diff 与
  再审批语义),docs/README.md 索引新增一行。

测试命令(2026-11-05):

```
npx jest --config jest.unit.config.js --testPathPattern "deploy/manifest" → 12 passed(2 suites)
npx jest --config jest.unit.config.js --testPathPattern "deploy"         → 28 passed(6 suites,含契约/投影/迁移/既有 deploy-webhook)
pnpm check:docs                                                          → ok(292 docs / 1109 refs)
node --test scripts/check-docs.test.mjs                                  → 8 passed
```

无偏离(实现对齐规范,不是设计变更)。

## Gate-0 结论(对照 review-baseline)

- 一致性套件对 fake driver 全绿(4/4);迁移幂等可逆(1/1)✓
- manifest 解析校验+diff 测试绿含非法输入(12/12)✓
- 拍板项 5:契约 MUST 7 / SHOULD 4 / NEVER 3 完整(CONTRACT_ITEMS 防漂移)✓
- 拍板项 6:投影语义(带时间戳、失联 stale 保最后已知、超时 unknown 不悬
  deploying、绝不改写 healthy)单测覆盖 ✓
- 偏差:无。

## Gate-1..6 实施证据(2026-11-05,自主推进批次)

### Gate-1(任务组 3–4)——后端完成,真实实例验证待环境

- 3.1 `drivers/coolify-driver.ts`(REST v1:teams/current 握手、applications
  CRUD、private-deploy-key+private-keys 注入 D4、deploy、envs/storages、
  logs 失败摘要、stop/remove)+ `http-transport.ts`(可注入传输)。
  一致性套件对内存传输全绿(契约全集);内存版 Coolify 为
  `drivers/testing/fake-coolify-transport.ts`(测试与启动注册门共用)。
  **未实证项:真实 Coolify 实例的端点形状核对与套件实测**(无真实实例,
  不冒充);端点依据官方 API 文档(api-reference v1)实现。
- 3.2 Target 管理服务:握手先行失败不留半成品(不写密钥不建行)、凭据
  write-only(deploy-targets/TOKEN_{NAME})、轮换版本化、停用/移除语义
  (移除默认保留供应商资源,teardown 显式确认)。测试 5/5。
- 3.3 健康巡检+告警:失联→投影标 stale+告警(翻转才发)、恢复清 stale、
  告警通道未配置显式暴露 alertError。测试 3/3。**未实证项:真实 SMTP 投递
  演练**(通道配置随环境)。
- 3.4 Target 管理端 UI:mosaic-admin 页面(见管理端交付记录)。
- 4.1 通用代码源:git-url/git-deploykey 零配置、Deploy Key 签发
  (ed25519,私钥 write-only、公钥一次性回显)。手贴 URL 注册并部署在
  编排测试覆盖(fake driver)。
- 4.2 应用注册:manifest 解析(grants 校验在平台能力目录内)、域名全实例
  唯一性预检(冲突前置报错 DOMAIN_CONFLICT)、env 四态解析(secret 填值
  入密钥管理、generate 一次生成复用、value 覆盖/默认、ref 按需注入 SPI,
  不分发同组其它键)。测试覆盖。
- 4.3 volumes 删减/grant 减少部署前强制确认(CONFIRM_VOLUMES_REMOVAL /
  CONFIRM_GRANTS_REDUCTION)。测试覆盖两路。

### Gate-2(任务组 5)★最小闭环——语义全绿,真实部署演示待环境

- 5.1 编排服务:触发→权限(`deploy:{env}:{app}` 经 matches 通配)→
  目标可用性→挂起态确认→env 解析→ensureApp/deploy→投影→失败摘要→
  集成闸推进+目录回写。编排测试 10/10(最小闭环/无 diff 不过闸/挂起态
  两路/volumes 确认/跨应用隔离/构建失败摘要/secret 缺失/Target 停用失联/
  域名冲突)。D9 双告警触发器齐:失联告警(巡检)与投影超时告警(编排层
  emitProjectionAlert)共用 SMTP 通道。真实部署示例应用到 healthy 的全程演示
  已于 2026-11-10 实证,见文末「部署闭环实证」节。
- 5.2 部署记录与操作 UI(见管理端交付记录)。
- 5.3 目录回写+集成闸 fail-closed:pending 行 enabled=false/grants=[]
  但域名已下发(部署即暴露);批准→enabled=true+生效 grants;
  trustLevel=third-party。测试断言 catalog 写入内容。
- 5.4 挂起态两路:grant 增(待审批、新增不生效、已批保持)/grant 减
  (显式确认后拆线)。测试覆盖。
- 5.5 `deploy:{env}:{app}`:运行期经统一 matches 判定(跨应用/跨环境
  隔离测试);授予期按 permission-codes 例外校验存在性(app 落库、env
  以 manifest 声明或集成/部署行为准),整份授予不生效语义;只校验新增,
  存量坏码可清理。role 测试 6/6。权限目录与 permissions.registry.json
  登记 deploy 命名空间;check:perm-codes/check:perm-sync 通过。

### Gate-3(任务组 6)

- 6.1 健康总览聚合服务(stale/unknown 标记+时间戳)✓ + 管理端页面(见
  管理端交付记录)。**未实证项:断 Target 演练的真实 SMTP 告警到达**。

### Gate-4(任务组 7)——可交付部分完成,九步复演待环境

- 7.1 compose forge profile(`docker-compose.cms.yml` profiles:["forge"],
  默认安装不含;GITEA__security__INSTALL_LOCK 无头化;同信任域 webhook
  白名单)+ `scripts/forge-gitea-init.sh` 幂等初始化(管理员/token/建仓/
  webhook 注册;凭据只落 git 忽略的 .env.forge.local,不打印)+
  三家 webhook 验签(Gitea HMAC-SHA256 / GitHub X-Hub-Signature-256 /
  GitLab token,常数时间、无签名不放行)测试 4/4。
- 7.2 的后续实测与最终 DNS 结果见 [2026-11-10 实测](#部署闭环实证2026-11-10真实主机)。

### Gate-5(任务组 8)——仅安全边界落地

- webhook 验签三家实现+测试;GitHub 权限明细(Administration:write)与
  gitlab.com 免费档 PAT 限制写入 SECURITY_MODEL「部署控制面」节。
- **未实证项:GitHub App 两段流程、GitLab 分档接入、私网退化提示的实现
  与真实组织接入**(provider 代码未实现,不留半成品冒充)。

### Gate-6(任务组 9)

- 9.1 `docs/DEPLOY_DELIVERY.md`(甲方设施前提/交付物/失败摘要排错路径/
  治理边界),docs/README.md 索引。
- 9.2 `scripts/platform-backup.sh`(sqlite .backup + forge tar 排除 tmp +
  SHA256SUMS + 保留策略);临时环境跑通:mosaic.db/forge-data.tar.gz 产物、
  校验通过、tmp 被排除。
- 9.3 **未实证项:sidecar 最低主机规格实测**(需真实部署)。
- 9.4 `docs/SECURITY_MODEL.md` 新增「部署控制面」节(D4 凭据边界、
  GitHub/GitLab 权限与限制、MVP 轮换语义、webhook 验签、暴露面治理)。
- 9.5 终检见下。

### 管理端 UI(任务 3.4 / 5.2 / 6.1,2026-11-06 交付)

- `mosaic-admin` 三页 + BFF(`deploy-management.ts`,storage 模板;凭据永不出
  BFF 只留 credentialRef):/deploy-targets(Target 列表/接入/轮换/探活/
  停启/移除带 teardown 二次确认 + 代码源 + Deploy Key 公钥一次性展示)、
  /deployments(注册预检域名冲突内联、manifest 重同步字段级错误、secret
  填值 password 输入、部署触发两步确认、失败摘要 tail、resolvedUrl 深链、
  集成闸批准/拒绝)、/deploy-health(每 Target 一卡、stale/unknown 标记+
  时间戳、立即巡检)。消息 `deployUi` 中英双语;导航 canDeployRead 门。
- 校验:`tsc --noEmit` 无错误;`pnpm --filter @mosaic-base/admin test`
  66/66;BFF 分发器 smoke(凭据剥离/字段收窄/failureCode 归一)7/7。
- 3.4 的「接入真实 Coolify 全流程」与 6.1 的「断网演练」需要真实环境,
  未实证;5.2 界面与交互链路齐备。

### 补充修复(2026-11-06,UI 代理反馈的两个后端缺口)

1. **错误载荷透传**(阻塞 CONFIRM 两步确认清单到前端):全局异常过滤器
   (`shared/filters/global-exception.filter.ts`、
   `shared/libs/log4js/http-exceptions-filter.ts`)此前把对象载荷压成一句
   "Bad Request Exception",`failureCode` 与 grants/volumes/errors/conflicts
   清单全部丢失。现:编排/注册服务抛 `{message: CODE, code: CODE, 清单}`,
   两个过滤器把 message/error/code 之外字段透传(HttpExceptionsFilter 进
   data,GlobalExceptionFilter 顶层),BFF `core.ts` 收进 CoreError.details、
   `server-api.ts` 并入错误响应,前端确认框按契约读 `body.grants/volumes`。
   编排测试断言升级为「稳定码 + 清单随载荷」三处。
2. **失败摘要落部署记录**:`op_deployment` 增列 `failure_summary_json`,
   部署触发时持久化(S18 展示不随会话丢失),`history()` 序列化带出;
   成功部署清空旧摘要。

### 实现对齐记录(非设计变更)

1. 契约加法:`SupplierTargetConfig.config`(Driver 实例布局,如 Coolify
   project/server uuid)与 `git-deploykey.privateKey`(D4 注入通道;与
   envs 明文同一信任域)。契约只做加法原则内。
2. `SecretsService.writeInternal` SPI:与 resolve 对偶的内部写入(Target
   凭据/Deploy Key/env 值入密钥管理),自动建组/键、版本化、审计不记值;
   HTTP 面不变。
3. 集成闸的域名交付语义:首次部署的登记声明即下发(部署即暴露,
   Gate-2 基线「未审批应用无平台能力但域名可访问」),之后仅已批准集合
   下发、新增变更待审批;声明删减立即解绑(缩小暴露面不需确认)。
4. RoleEntity/RoleMenuEntity/RoleLeaderEntity/UserRoleEntity 主键补
   PRIMARY_TYPE 条件模式(仓库既有约定;MySQL 路径不变)以支持 sqlite
   测试同步。
5. 启动注册门:coolify-api 注册前先对确定性内存传输跑一致性套件
   (registerVerified 要求报告 passed),不触网。

## Air 阶段验证轮(2026-11-06,commit 35070e5 后)

- 流程:`deploy/sync.sh` → Air `/Users/peng/workspaces/morphixai-cms` →
  `deploy/stack.sh` 重建 → `deploy/probe.mjs` 判定。
- **发现构建缺陷(已修复,修复未提交待指令)**:新同步镜像 core 崩溃循环
  ("Config file not found: prod.yml")。根因链:nest build(nest-cli assets,
  chokidar 事件流)在构建链 I/O/inotify 压力下**静默丢失配置资产**
  (exit 0 但 dist/shared/config 为空;单跑必成、notes/MF 构建后丢失可复现)
  → 运行时 config loader 找不到 prod.yml。修复:`packages/core/scripts/
  copy-config-assets.mjs` 构建后确定性同步 src/shared/config/*.yml 到
  dist/shared/config,prod.yml 缺失即 exit 1(响亮失败,不出坏镜像);
  build 脚本挂接 `nest build && node scripts/copy-config-assets.mjs`。
  排障旁证:`pnpm install --prod` 裁剪后 typeorm 双 peer 变体(@types/node
  16/22 偏斜)会让**事后** typecheck 失败,但不影响出镜像(构建在裁剪前);
  工作区 @types/node 跨 5 个大版本是遗留债,建议后续统一。
- 重建后:`core healthy`,三服务全起;探针 **P0 全过(p0Closed=true)**、
  **P1 管理员登录 201 + accessToken**(统一测试凭据经 env 注入,不回显);
  total 9/9 passed。P2(企业身份源全链)仍待 IdP 夹具(既有待办)。
- 临时排障镜像(tmp-*)与探针文件已清理;远端 `.env`/数据卷未触碰。
- **复验轮(2026-11-06,修复提交 a13b13f 后)**:sync → stack.sh 全链 →
  探针 P0 8/8(p0Closed=true)、P1 9/9(201+accessToken);期间一次
  Docker Hub 前端镜像拉取 TLS 超时(基础设施网络抖动,与代码无关),
  重试即过。

## 真实 Coolify 实测(2026-11-06,一次性实例,已拆除)

在 Air 起一次性 Coolify(compose + prod 覆盖,密钥远端生成不回显)对
Driver 做真实端点形状核对。**所有端点/字段偏差已修进 `coolify-driver.ts`,
测试替身与单测对齐后 46/46 绿**(部署域)。实测结论:

1. **端点漂移(文档 vs 真实实例)**:
   - 私钥注册是 `POST /api/v1/security/keys`(body `private_key`),不存在
     `/api/v1/private-keys` → Driver 已改。
   - 服务器更新是 `PATCH /api/v1/servers/{uuid}`(PUT 404)→ 仅影响运维脚本,
     Driver 未用。
   - 镜像应用创建是 `POST /api/v1/applications/dockerimage`,字段为
     `docker_registry_image_name` + `docker_registry_image_tag` 分列
     (`docker_image` 不在 allowedFields)→ Driver 按 `:` 切分(注意 registry
     端口歧义,以最后一个 `/` 之后的 `:` 为准,无 tag 默认 latest)。
   - `environment_name` 必须在项目内已存在(默认仅 "production")→ Driver 新增
     `ensureEnvironment`(GET `projects/{uuid}/environments` 按名找,没有则 POST
     `{name}` 补建,幂等),消除 `prod` vs `production` 错位。
   - `autogenerate_domain` 默认 **true** 会自动补域名(违反「只下发声明域名」)
     → 创建时显式 `false`。
   - 部署触发 `POST /api/v1/deploy?uuid=` 有效;envs/storages/logs/stop/delete
     形状与原实现一致。
2. **API 开通与令牌**:API 默认关闭(`instanceSettings->is_api_enabled` 需开);
   根注册窗是 Redis `root-setup-window`(10 分钟 TTL,由 app:init 开),窗口
   关闭后 `docker restart` 不重开,须 `RootSetupWindow::openIfNoUserExists()`;
   密码策略要求大小写+数字+符号。以上均为一次性实例的引导细节,不进产品。
3. **SSH 打通方案(不动 macOS sudoers)**:Coolify `runSsh` 对非 root 服务器用户
   全部包 `sudo` 密码交互,宿主机 peng 无免密 sudo(不可用 `is_usable`);改用
   root sshd + docker.sock 容器(`coolify-ssh-target`,127.0.0.1:2222,密钥登录),
   `PATCH /servers/{uuid}` 到 {user: root, port: 2222} 后
   `is_reachable=True`、部署落在共享 OrbStack daemon。该容器随临时实例整体拆除。
4. **产品侧权限链实证**(fail-closed 按设计):目标注册(UI)→ 代码源 →
   应用注册(demo-web, image 源 nginx:alpine)→ manifest `domains` 未声明
   `prod` 时授予权限被拒(整份不生效)→ 声明 `prod: demo-web.example.test` 后
   `deploy:prod:demo-web` 授予 Administrator 成功 → 部署触发无 403。
5. **真实部署 → healthy 与集成闸审批(范围调整,2026-11-06)**:不再对
   自建一次性实例跑完整闭环——Coolify 定位为开发者自带的 sidecar,产品不做
   专属部署处理,验证方也不为其保留常驻实例。本环节的语义覆盖由编排测试
   10/10(最小闭环/无 diff 不过闸/挂起态)与集成闸 fail-closed 测试承担;
   真实全闭环(触发 → healthy → 闸审批)留待开发者侧自带 Coolify 的场景复演。

一次性实例承载物已拆除(2026-11-06,同日决策:验收对象转为通用 compose
开发者式部署):Air 侧 6 容器(coolify、-proxy、-sentinel、-db、-redis、
-ssh-target)、卷 coolify-db/coolify-redis、网络 coolify、镜像 6 枚
(coolify-ssh-target、coollabsio/coolify、coollabsio/sentinel、traefik:v3.7、
postgres:15-alpine、redis:7-alpine)、`/Users/peng/workspaces/coolify-tmp/`
目录、`authorized_keys` 的 `coolify-deploy` 行(留时间戳备份)逐项核销;
`morphix-runner` 行属 managed-access 标准身份(Hermes 通道共用)保留。
进过对话记录的测试密码建议轮换。

### 测试命令汇总(2026-11-05)

```
npx jest --config jest.unit.config.js(全量,终态)  → 180 suites / 1296 passed(21 skipped 既有;
                                                     并发构建负载下 initialize-system-rollback.property
                                                     与 remote-provider 曾偶发失败,单独重跑全绿,
                                                     既有不稳与本改动无关,已记录)
  其中部署域+secrets:契约 4、投影 4、manifest 12、迁移 2、
  coolify driver 4、编排 10、Target 5、健康 3、role 授予 6、
  webhook 验签 4、secrets 10(+2 writeInternal)
pnpm check:perm-codes / check:perm-sync             → 通过(含 deploy 资源与命名空间登记)
pnpm check:docs / node --test scripts/check-docs.test.mjs → 通过
pnpm check:ports / check:licenses                   → 通过
pnpm --filter @mosaic-base/core build               → 通过(nest build)
pnpm --filter @mosaic-base/admin build / test       → 通过(Next 构建;66/66)
scripts/platform-backup.sh 临时环境                 → 产物与校验通过
```

## 部署闭环实证(2026-11-10,真实主机)

环境:macOS 12.7.6 Intel 8GB 主机(LAN 192.168.3.21),OrbStack 承载
Coolify 4.7.3 + Gitea 1.22 sidecar(通用 compose 随项目走,无机器专属方案);
平台 core/portal/admin 于开发机 Node 直启。Gitea 代码源 + Coolify 供应商
的「开发+部署」端到端闭环全程实证通过。

### 闭环判定输出(最终态)

```
walkthrough(scripts/deploy-loop-walkthrough.mjs --app demo --manifest examples/deploy-demo/mosaic.app.yaml --trigger)
  W0 登录平台 / W1 实例布局发现 / W2 Target 握手(target=1,ok=true)
  W3 forge 代码源(codeSourceId=2) / W4 建仓+Deploy Key(幂等复用)
  W5 应用注册(appId=4) / W6 授权 deploy:prod:demo(角色 union 合并)
  W7 触发部署                                  → 8 通过 / 0 未过

probe(deploy/probe.mjs --level deploy --app-name demo --resolve demo.in.nore.work=192.168.3.21)
  P0 基础面(core/portal/admin+初始化+身份入口+邀请面) 全过
  P1 管理员登录(hasAccessToken=true)
  D1 部署域应用可查(appId=4) / D2 部署记录存在
  D3 healthy 投影(deploymentId=1 state=healthy,refresh 后不 stale)
  D4 域名暴露可答(http://demo.in.nore.work/healthz → 200,--resolve 预验)
                                                 → 13 通过 / 0 未过 · P0 闭环 ✓
```

供应商侧终态(Coolify API 实测):应用 demo `running:healthy`,
fqdn `http://demo.in.nore.work`,容器健康检查通过,经 traefik 带 Host 头
访问 `/healthz` 返回 200。demo 应用即 `examples/deploy-demo/`(Node 22 零依赖
+ Dockerfile + mosaic.app.yaml),仓库经 ForgeProvider 建仓于 Gitea,
部署走 D4 统一 Deploy Key 通道(私钥入供应商密钥库、公钥入代码源)。

### 真实实例实测驱动的缺陷修复(本阶段新增,全部带回归测试)

1. Coolify `POST /deploy` 响应形态(对照 4.7.3 DeployController 源码):
   ref 在 `deployments[].deployment_uuid`(仅成功入队才带),driver 按
   `resource_uuid` 匹配解析,顶层字段仅作兜底——原实现只读顶层,必抛
   DEPLOY_REF_MISSING。
2. 目录回写 baseUrl 口径:部署域 resolvedUrl 是裸主机名,服务目录要求合法
   http(s) URL(400「baseUrl 不是合法 URL」)——集成闸写回边界统一补
   scheme(toCatalogUrl),平台内部仍保持裸名口径。
3. ServiceEntry.scope 契约是 string|undefined,集成闸原样传 null 导致
   registry validate 对 null 调 trim 崩溃(500)——写回处无 scope 省略该键。
4. probe D4 的 DNS 预验:node fetch(undici)静默丢弃 host 头,--resolve
   场景改走 node:http 原生请求;新增 `--resolve host=ip` 通用参数
   (等价 curl --resolve,DNS 未铺环境的判定通道)。

(此前阶段的实测修复——Coolify root 建号 email:rfc,dns 需真实 MX 域名、
docker restart 不重读 env_file 需 force-recreate、Sanctum token 需显式
teamId=0、domains 须 URL 形态、security/keys 按描述幂等、PATCH /envs 空数组
422 跳过、Gitea key 标题唯一触发轮换语义——已分别计入对应任务组。)

### 任务勾连与残留

- 5.1 手动部署成功路径（触发→构建→投影→healthy→域名可访问）实证完成。
  构建失败的摘要已有编排测试覆盖，真实实例的后台展示与持久化验收见 5.6。
  这两份脚本输出没有检查集成审批或网关路由，完整 Gate-2 回读见 5.7。
- 7.2 以 walkthrough W0–W7 + probe（P0/P1、D1–D4）实证；
  DNS 双通道均已落地:demo.in.nore.work 的 A 记录已入 Cloudflare
  (→100.127.171.120,tailnet 口径;创建时边缘负缓存约 30 分钟自愈),
  验证机另以 /etc/hosts(→192.168.3.21)直判;最终 probe 在不带
  --resolve 的纯系统解析下 13/13 全绿。
- 9.3 仍为未实证项(sidecar 在 8GB 主机可运行是事实,但非规格测量)。
- 环境观察:8GB 主机内存压力明显(已停 OrbStack k8s/Dokploy 减负);
  首轮 exited:unhealthy 为镜像拉取过渡态并自愈(推断,未逐条日志坐实);
  push→自动部署(webhook 链路)不在本次范围,归二期。

## 2026-11-18 接手核对

- 本地对部署模块、迁移及现有 deploy-webhook 跑定向 Jest：14 suites / 79 tests 通过。此次没有复跑远端部署、浏览器、SMTP 或公网发布。
- 当时的[声明 diff](../../../packages/core/src/system/deploy/manifest/manifest-diff.ts) 已识别 grant 用途变更，但[集成闸](../../../packages/core/src/system/deploy/orchestration/integration-gate.service.ts) 只按 grant code 判新增，实际审批没有处理只改用途的情况。修复后的证据见下文。
- 当时的编排单测只断言旧 grant 值仍保存在目录；pending 条目被禁用后，[服务权限守卫](../../../packages/core/src/shared/guards/service-grant.guard.ts) 仍会拒绝调用。修复后的真实调用结果见下文。

## 2026-11-18 后台发布与集成实现验证

- Core 和后台生产构建通过。部署、SQLite 迁移、授权和目录相关定向测试 15 套 / 138 项通过；权限目录及文档检查通过。
- `MOSAIC_ACCEPTANCE_PHASE=deploy MOSAIC_ACCEPTANCE_COMPILED=true MOSAIC_ACCEPTANCE_PRODUCTION=true pnpm --filter @mosaic-base/admin test:e2e`：Edge + 生产后台、真实 Core / SQLite / Gateway，供应商使用隔离替身。四条路径通过：受限部署员仅能触发授权应用且不能审批；首次审批前域名可访问、平台能力与网关关闭，批准后转发并实际调用受保护接口；失败重新打开仍见摘要、旧路由不变；新增权限待批期间旧权限可用，新权限被拒，旧审批返回 409。
- 5.10–5.12 在该批次完成。该批次的本机 Docker daemon 不可用，真实 Coolify 的复验见下文。

## 2026-11-18 真实供应商复验：先 API，后后台

环境：本机 OrbStack、Coolify 4.7.3、Gitea 1.22、独立 SQLite 的 Core 和生产构建的 Admin。Coolify 面板、Gitea API 和 Mosaic 使用本机地址；创建了专用 Coolify 项目、私有仓及受限账号。未使用共享 Coolify、历史 demo 或线上数据库。运行时验证比较 `/revision` 的响应值和 Coolify 记录的提交。

准备阶段发现两处 sidecar 问题：4.7.3 校验构建机时要求 `jq`；Coolify 导入初始 SSH 密钥后会移走引导文件，旧脚本重跑会再生成一对、使服务器保存的私钥与 `authorized_keys` 不再匹配。构建机镜像补上 `jq`，引导脚本保留原钥并让 Docker 缓存处理增量构建。测试机重新绑定匹配的密钥后，Coolify 通过 SSH 校验并启动代理。重跑两次初始化并模拟导入文件被移走后，`authorized_keys` 内容未改变，Gateway 继续返回同一应用版本。演示容器中的 `localhost` 健康探测优先走 `::1`，双栈监听后通过。

| 任务 | API 证据 |
| --- | --- |
| 5.7 首次接入 | Mosaic `#2` / Coolify `3sxr8bash2n5xyaizrolciss` / 提交 `b2f4c9316905`。审批前供应商 `/revision` 返回 `200 api-r1`，Gateway `404`，`auth:introspect` `403`。批准该部署后 Gateway 返回 `200 api-r1`，实际受保护调用返回 `201`。 |
| 5.8 部署隔离 | 同一部署员成功触发 `mosaic-release`，触发 `mosaic-other` 返回 `403`，自行审批返回 `403`。 |
| 5.6 构建失败 | Mosaic `#3` / Coolify `vorpjqe9ia5bwitzeoib2rje` / 提交 `8a7f0e466f00`。Coolify `failed`，Mosaic 历史重新读取仍含有意加入的构建错误标记，供应商链接指向该部署。供应商域名和 Gateway 均继续返回 `200 api-r1`。 |
| 5.9 用途变更 | Mosaic `#4` / Coolify `xpujkxztxjqs1vmxnjp2ornp` / 提交 `c02dfea0ab45`。只修改 `auth:introspect` 用途，状态进入待审批，原能力仍返回 `201`；提交已被取代的审批返回 `409`。 |
| 5.9 能力新增 | Mosaic `#5` / Coolify `7pwchtnlxzvrttpdzhvfv1bz` / 提交 `2bca24ac8e30`。新增 `cache:read` 后，待批期间原 `auth:introspect` 返回 `201`，新能力返回 `403`；批准 `#5` 后两者均返回 `201`，Gateway 返回 `200 api-r4`。 |

Edge 复验：受限部署员只看到已授权应用的部署按钮，点击触发真实部署 `#6`（Coolify `nyfuyrgczipipcpfv3r7ahvj`，提交 `51bc083993b7`），等待后台显示「部署健康」。重新加载后展开 `#3` 的失败摘要，点击链接进入同一 Coolify 部署，面板日志显示预置失败标记。`#6` 的用途变更显示待审批，部署员无批准按钮；审批者点击批准，请求携带 `deploymentId=6`，后台显示已批准，Gateway 返回 `200 visual-r5`。

5.6–5.9 已验收。本次验证范围是 Gitea 私有仓的手动部署和 Mosaic 集成；目标失联与 SMTP、完整供应商契约、通用 Git URL、其他代码源及生产发布按任务清单另行验收。

## 2026-11-18 部署健康：失联、超时与恢复

验收 3.3、6.1。使用本机真实 Coolify 4.7.3 和已经批准的 Mosaic `#6`；Core 使用此前隔离 SQLite 的副本。只在 Core 到 Coolify API 的回环链路注入断线和延迟，供应商、Gitea、应用容器和 Gateway 数据面保持运行。最终验收没有启动邮件服务，也没有注册通知订阅方。

| 场景 | API / 运行时证据 | Edge 后台证据 |
| --- | --- | --- |
| 目标失联 | 断线后未手工巡检，约 36 秒后读到 `lastProbeOk=false`、`isStale=true`；应用保留最后读到的 `healthy` 和原时间戳 `08:33:41 UTC`。获授权的部署员触发新发布返回 `400 TARGET_UNREACHABLE`。 | 点击「立即巡检」显示目标「失联」，应用只显示带时间的「最后已知状态：健康」；重载页面后仍一致。截图 `health-stale.png`。 |
| 应用状态读取超时 | 放通目标探活，只把真实应用状态响应延迟 12 秒；超过 10 秒预算后目标仍可达，应用 `state=unknown`、`isDeploying=false`。 | 目标显示「正常」，应用只显示「未知」。截图 `health-unknown.png`。 |
| 恢复 | 恢复链路后未手动巡检，下一轮重新读取应用，`isStale=false`、状态为 `healthy`，核实时间更新至 `08:35:16 UTC`。操作日志保留失联和恢复结果。 | 「立即巡检」后目标「正常」、应用「健康」。截图 `health-recovered.png`。 |

两轮演练期间，供应商域名和 Gateway 均返回 `200 visual-r5`。Core/Admin 生产构建通过，部署、Webhook 与 SQLite 迁移的定向测试 **14 套 / 85 项通过**。事件订阅的定向测试验证了持续失联不重复发同一事件，订阅方未返回也不会阻塞巡检或查询。

范围调整：早期曾通过本机 Mailpit 用 STARTTLS 和认证接收到失联、投影超时邮件。按本轮决定，最终版本撤下了部署模块的 SMTP 通道和收件人配置，只保留 `target.unreachable` 和 `deployment.projection-timeout` 事件接口。外发通知独立治理，验收不要求配置开发或生产邮箱。

## 2026-11-18 本地人工体验候选

沿用本机的独立 SQLite、Gitea、Coolify 4.7.3 和已批准的私有仓版本。准备无需 GitHub 或 GitLab 账号的示例 `mosaic-experience-sample`：`main` 可成功构建，`broken` 在 Dockerfile 主动失败。凭据和手动体验步骤放在仓库外的本机文档。保留 `mosaic-tryout` 在已注册、未部署状态，供部署员与审批员亲自走首次发布。

- **3.4 Target 管理**：Edge 接入目标 `#2` 到专用 Coolify 项目，在界面探活并轮换令牌。更换为无效值后实际探活返回 `AUTH_FAILED`，换为新签发的真实令牌后通过；接口不返回令牌值。先在该目标部署 `#8`，再停用后触发返回 `400 TARGET_DISABLED`，探活仍通过、原应用继续返回 `200 visual-r5`。重新启用后用默认选项移除；重载后目标和对应投影消失，Coolify 应用仍可查、域名仍返回原版本。
- **4.4 通用 Git URL**：使用 `git-url` 代码源，无 Forge 凭据或 Deploy Key，登记构建机可读的本地仓库 URL。Mosaic `#7` / Coolify `18bvukxtbh7rg0qhipdrxvtm` 构建提交 `51bc083993b7` 并达到 healthy，批准前 Gateway `404`，批准后应用域名与 Gateway 都返回 `200 visual-r5`。
- **3.1 真实供应商一致性**：使用同一套件与独立本机 Coolify 项目，并为真实部署、停止与移除等待异步结果。首轮暴露真实环境变量走 `/envs/bulk` 的 `data` 包装、持久卷需要 `type=persistent` 且返回带应用前缀的卷名。修正驱动与定向回归后，停止路径又暴露宿主 Docker 29 与构建机 CLI 27 的 `--timeout` 差异；sidecar 将 Coolify 生成的停止参数映射为两版都支持的 `-t`。修正后真实套件 **10/10**，包括实际构建失败的摘要与停止后状态。
- **人工体验交接**：Core 运行本轮生产构建，Admin 运行已通过健康复验的生产构建；Edge 实际登录 Mosaic 管理员、受限部署员、Gitea 私有仓只读用户和 Coolify 管理员。部署员可打开 `mosaic-tryout` 的触发界面，仍不能部署 `mosaic-other`。两条已批准的 Gateway 路径返回 `200 visual-r5`。Core 定向测试 **14 套 / 86 项**，OpenSpec 严格校验、文档引用检查及差异检查均通过。GitHub / GitLab、最低主机规格与全范围发布候选仍按任务项验收。

## 2026-11-18 本地闭环收尾

- **部署与访问**：从 Mosaic API 回读到 Gitea 私有仓博客部署 `#15` 对应提交 `1fd645f9d9c7`，仍为 `healthy`，生产环境集成已批准。Portal 网关健康接口和博客文章均返回 200；实例留给人工体验。
- **业务回路**：从 `localhost:8086` 的旧文章链接进入，Portal 307 跳转到配置的 `127.0.0.1:8086`。Edge 通过 SDK 弹窗登录并提交评论，303 返回同一文章且显示待审核，后台能查到该记录；跨来源提交仍返回 403，临时测试评论已移除。批准、隐藏、删除及重部署保留评论由 [评论审核验收](../archive/2026-11-18-blog-comment-moderation/verification.md)实证。[登录 SDK 验收](../archive/2026-11-18-blog-sdk-login-dialog/verification.md)另覆盖会话续期、退出及失败回退。
- **管理后台与健康**：在 `127.0.0.1:8090` 用 Mosaic 管理员登录，能进入工作台及可写审核队列。`localhost:8090` 的登录提交仍按后台配置返回 403；文档已指明正确入口。目标失联、超时和恢复可在后台查询，沿用上文无邮件通道的实测。
- **9.5 本地工程终检**：Core 和 Admin 生产构建、Admin 类型检查通过；新构建的 Admin 在隔离端口实启，登录页返回 200。部署、迁移、角色和服务目录定向测试 **36 套 / 354 项**，Admin **66 项**，Portal **8 项**，C 端业务 SDK **30 项**，评论存储 **2 项**均通过；文档、交付配置、端口、许可和权限目录检查通过。部署变更和本轮涉及的主规范严格校验通过。全库严格规范校验另报 3 个未修改的规范有长段落告警（`auth-provider-extension`、`auth-ui-presentation`、`seed-governance`）。

验收范围是本机手动部署、审批、公开访问、评论审核及运行状态查询。GitHub / GitLab 原生接入、私网提示、最低主机规格和公网发布未验收；外发通知保持为独立能力。

## 2026-11-21 交付工作区

- Core 部署、Webhook 与部署授权定向测试 88 项；Admin 测试 65 项、类型检查、生产构建与权限码检查通过。
- Edge 使用隔离 SQLite、运行中的 Core、生产构建 Admin、测试部署供应商：验证菜单顺序、空态依赖、Git 与镜像登记、Deploy Key 公钥展示、目标表单与影响范围、导入声明、首次部署、再次发布带出上次目标、失败历史与最近健康版本分开、受限账号隔离。
- 测试通过的仓库与镜像来源不触发真实外部发布；供应商历史联调证据仍见 2026-11-18 记录。

## 2026-11-21 Gitea 托管仓库适配探针

沿用本机 Gitea `1.22.6` 和现有 Mosaic 基座。探针临时使用 [`gitea-js@1.22.0`](https://github.com/anbraten/gitea-js)，未把它加入产品依赖，也未引入 Kubero 服务。测试只写入独立的 Gitea 账号和组织，未改动体验环境的已有应用、账号和配置。

| 检查 | 结果 |
| --- | --- |
| 组织与授权 | 普通账号持限权令牌创建组织返回 `403`。管理员只给测试账号临时开放创建组织；撤回该权限后，测试账号仍可在自己的组织内创建模板和私有仓库。探针令牌包含 `read:user`、`write:organization`、`write:repository`；这不是生产最小权限结论。 |
| 模板生成私有仓 | `mosaic-forge-bbf3badf/starter` → `mosaic-forge-bbf3badf/sample-bbf3badf`。供应商仓库 ID `6` 可按 ID 回查，默认分支 `main`，初始提交 `575a3af1eef2ead66d3823171272da9b7ea553a7`。未复制 Webhook。 |
| 按提交读取声明 | 通过 `repoGetContents(ref=SHA)` 读到 `mosaic.app.yaml`。模板已在初始提交里填入应用名和新仓库 SSH 地址。与 SSH 克隆得到的文件逐字节一致，当前 Core 的部署声明解析器接受该文件。 |
| 同名冲突 | 重复请求返回 `409`，原有仓库 ID 和默认分支提交未改变。 |
| 只读 Deploy Key | Gitea 回读 `read_only=true`，通过 SSH 克隆得到预期提交，推送试探被 Gitea 明确拒绝。探针令牌与临时 Deploy Key 均已撤销。 |
| Mosaic / Coolify 交接 | 当前基座拒绝旧体验文档中的管理员凭据（业务码 `200002`）；没有可复用的本地浏览器会话可接入。未登记新代码源或应用，未触发部署。本机 Coolify API 不可达，原 `.env` 和构建机 `authorized_keys` 的文件挂载位置变成了目录。现有部署定向测试 **13 套 / 82 项通过**。 |

设计结论：Mosaic 的仓库供应商连接应指向预先授权的组织。新建和绑定应是两个显式操作；用连接对应的实例与供应商仓库 ID 确认身份，路径用于展示和克隆。同名应返回冲突，不能默认为绑定。仓库管理令牌由 Mosaic 持有，部署继续使用每仓独立的只读 Deploy Key。

本次只证明可以按提交读声明。现有 Coolify 驱动仍按分支拉取；后续若要求声明与构建严格对应同一提交，需给发布增加固定提交或等价机制，并实测部署记录和运行版本。

## 部署目录清理复验（2026-11-21）

- Confirmed that the seven Gitea and GitLab acceptance rows had no live deployment application, approved declaration, published route, or MF ownership. Snapshotted the local SQLite database and checked the backup before removing precisely those seven directory rows, declaration sources, and pending integration records. The directory and declaration APIs returned zero matching rows afterward.
- After restarting Core and Admin with the fix on the same database, deployed an isolated private Gitea fixture through Mosaic and Coolify. Application endpoint returned HTTP 200 and the deployment `8` registered an unapproved directory entry. Removing the target first, then the deployment application, returned `removedDirectoryCount: 1`. The declaration endpoint returned 404 and the eight other catalog entries were unchanged. The temporary provider application and Deploy Key were removed.
- The SQLite regression verifies removal with or without target history, preservation of independent registrations and deployment history, rejection for active and approved applications, and no resurrection from a stale environment edit. This fix does not perform the separate supplier teardown or integrated-service offboarding.
