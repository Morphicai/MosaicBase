# Verification

持续记录实施证据;每道阶段门(Gate-0..6)向用户汇报前在此汇总。偏离 review-baseline.md 的实现对齐不改基线,记录理由。

## Gate-0(任务组 1+2:契约/实体/迁移/投影 + manifest 规范)

### 任务组 1:地基(已完成)

- 1.1 契约层:`packages/optimus-api/src/system/deploy/contract/supplier-contract.ts`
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

测试命令(2026-11-05,packages/optimus-api):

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
- 7.2 零外部账号九步全程复演已于 2026-11-10 实证(walkthrough W0-W7 +
  probe D1-D4 全绿;DNS 以 --resolve 预验,公网记录为后续项),见文末
  「部署闭环实证」节。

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
  → 运行时 config loader 找不到 prod.yml。修复:`packages/optimus-api/scripts/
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

- 5.1 主链路(触发→构建→投影→healthy)实证完成;「制造构建失败验证摘要
  可见」以编排测试 10/10 覆盖,真实实例的失败摘要演示留尾。
- 7.2 九步全程复演以 walkthrough W0-W7 + probe D1-D4 形态实证;
  DNS 双通道均已落地:demo.in.nore.work 的 A 记录已入 Cloudflare
  (→100.127.171.120,tailnet 口径;创建时边缘负缓存约 30 分钟自愈),
  验证机另以 /etc/hosts(→192.168.3.21)直判;最终 probe 在不带
  --resolve 的纯系统解析下 13/13 全绿。
- 9.3 仍为未实证项(sidecar 在 8GB 主机可运行是事实,但非规格测量)。
- 环境观察:8GB 主机内存压力明显(已停 OrbStack k8s/Dokploy 减负);
  首轮 exited:unhealthy 为镜像拉取过渡态并自愈(推断,未逐条日志坐实);
  push→自动部署(webhook 链路)不在本次范围,归二期。
