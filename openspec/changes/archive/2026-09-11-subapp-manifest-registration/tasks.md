## 1. 先定五个 Open Question

- [x] 1.1 ~~定 OQ1~~ **已定：单独成包**，api 与 ui 都 import。
      例外边界（仅限 platform 命名空间）写进包 README
- [x] 1.2 ~~定 OQ2~~ **已定：服务状态页加待决区**。裁决要看的上下文全在那一页
- [x] 1.3 ~~定 OQ3~~ **已定：端点拉取，路径约定固定**。子应用调不了登记接口；
      拉取与 health/metrics/tools 同模式，且符合注册制语义
- [x] 1.4 ~~定 OQ4~~ **已定：区分，推导来的动作带标记**。
      那些标记是缺口 ③ 未来收敛时的待办清单
- [x] 1.5 ~~OQ5~~ **已定：本期不改 `routes.js` 形态**，只改它的数据来源。转 TS 另开变更

## 2. 定协议 v1（纯设计，不动代码）

- [x] 2.1 ~~字段表~~ 见 design「协议 v1 · 字段表」。`baseUrl` 不进 manifest
      （子应用不知道自己被挂在哪），全用相对路径
- [x] 2.2 ~~变更档位~~ 已逐字段标注。`entryType` 也列为必须裁决——
      从 none 改成 embed 等于给自己开一个后台入口
- [x] 2.3 ~~指纹算法~~ 只对自声明字段算（含平台裁决字段会让平台改一次
      sortOrder 就产生假的"子应用变更"）；键排序、数组保序、空值归一
- [x] 2.4 ~~版本策略~~ 只承诺保留上一版；超出范围不生效并保留上一个生效版本；
      解析必须按版本分支，v1 的解析函数只增不改
- [x] 2.5 ~~路径/时机/鉴权~~ `/.well-known/optimus-manifest`，不做 manifestPath 字段；
      低频轮询（5min）+ 手动刷新；**不鉴权**（不含凭据与数据，同 /health 一档）

## 3. 平台先声明权限（纯新增，不改行为）

- [x] 3.1 ~~改 `packages/permission`~~ **新增 `defineCatalog`,不动 `definePermissions`**
      （纯增量,原 40 个测试未受影响）。意外收获:catalog 形态**不需要 `as const`**——
      动作是对象的键,TS 对键的推断天然保持字面量;数组形态才会退化。已加测试钉住
- [x] 3.2 ~~创建平台声明~~ `packages/platform-permissions`，**19 个资源**（不是 18——
      `platform:permission` 的类级 `@PermResource` 是活的，尽管三个方法全 `@AllowNoPerm`）。
      28 个动作标 `derived`
- [x] 3.3 ~~人工核对~~ 逐个 controller 看过：activity 1 个 `@Get`、operation-log 5 个全 `@Get`、
      order 3 个全 `@Get`、appointment 两个管理端 `@Get` 都是显式 `@Perm`（那个 `@Post`
      是 `@ClientUserAuth`，正确排除）。**backup 有 `write`**（`POST /backups/trigger`），
      任务描述里说的 5 个只读资源实际是 4 个
- [x] 3.4 ~~基线~~ 154 / 131 / 0，与基线一致。本步纯新增，无行为改变

## 4. 对账工具 perm:sync

- [x] 4.1 ~~`--check`~~ 三类致命：缺声明 / 多声明 / 来源不符。
      第四类**休眠资源**（有 `@PermResource` 但零活端点，如 `platform:permission`）
      单列且不致命——那是合法状态，不是目录腐烂
- [x] 4.2 ~~`--write`~~ 一致时无操作；补回动作时**保留已有 purpose**（用途是人写的，
      扫描器造不出来）。无第三档自动同步，传别的参数直接退出码 2
- [x] 4.3 ~~会红~~ 三种都验过：删 `role:write`→缺声明；加 `order:delete`→多声明；
      把 `order:read` 标成 explicit→来源不符。均退出码 1。
      （第一次验证用的替换串没匹配上，看着像“没拦住”，实为测试写错）
- [x] 4.4 ~~不假红~~ 在 controller 类注释里塞 `@Perm("platform:nonexistent:read")`
      与 `@AllowNoPerm`，对账仍通过。三个正则全部锚定 `^@`
- [x] 4.5 ~~接入 CI~~ `.github/workflows/perm-codes.yml` 加一步；
      install filter 改成 `@optimus/platform-permissions...`（已验证连带解析出 permission）。
      根 `package.json` 加 `check:perm-sync` / `perm:sync:write` 两个脚本

## 5. 服务目录接收 manifest

- [x] 5.1 ~~migration~~ `db/service_registry_manifest.sql` + review migration，并同步进
      `service_ops_tables.sql`（新库一步到位，这是 trust_model 那次踩过的坑）。
      目录补 10 个 manifest/裁决列、新增 `op_sys_service_manifest_history`（11 列）。
      **不复用 `grants`**——那是「平台授予这个服务的能力」，方向与 manifest 相反，
      混一个字段下一个人必然搞错。
      三处刻意的取舍：
      1. `manifest` 只存**解析后的自声明字段**，平台裁决字段不落库——
         存进去会让读库的人以为它们生效了；被忽略了什么记在历史表的
         `ignored_fields` 里（拉取模式没有回给子应用的通道，只能给管理员看）
      2. `manifest_failed_at` 单独一列——只有 `manifest_error` 说不清
         「是刚失败还是三天前」
      3. 历史表**没有** `UNIQUE(service_key, fingerprint)`：幂等由应用层比对目录行的
         指纹完成，唯一索引会把 A→B→A 的回滚静默吞掉，而回滚是最该留痕的变更
      验证：dev 库执行后自检返回 6 列 / 1 表，review migration 再补 4 列；另建 scratch 库跑
      `optimus-minimal + service_ops_tables`，与迁移后的库**逐列比对含注释全部一致**，
      历史表 11 列一致（比对时抓到 `manifest_failed_at` 两份注释不同，已统一）。
      `toEntry()` 与 `upsert()` 都是显式白名单，所以新列既不会漏进 API 响应、
      也不会被管理端写入
- [x] 5.2 ~~按固定路径拉取~~ `manifest/service-manifest.service.ts`，
      固定路径 `/.well-known/optimus-manifest`，60s 一轮。
      **独立 interval 而不是折进 `ServiceProbeService`**：那个类的注释明确写着
      「状态只存内存——落库是浪费」，而 manifest 恰恰必须持久化，塞进去会跟
      它自己的理由矛盾。
      **本类不改任何生效字段**——只存 `manifest` 列 + 留一条历史；把自声明字段
      真正应用到 `path_prefix` / `perm_code` 等列上是组 7 的事（其中一部分必须
      先经裁决：`pathPrefix` 有唯一索引，声明 `/` 就能劫持全站 C 端分流，
      那不能是拉取的副作用）。
      真实环境验证：7 个内置服务里只有 partner-service 有这个端点，其余全部
      记下失败且 `manifest` 一列未动、历史表 0 行；错误文案区分得出
      「在跑但没这个端点」(HTTP 404) 与「没起」(fetch failed)
- [x] 5.3 ~~平台裁决字段忽略并留痕 + 展示~~ 判定在 `manifest.parser.ts` 的
      `PLATFORM_ADJUDICATED`（7 个字段各带一句原因，解析时进 `ignored[]`），
      落库进历史表的 `ignored_fields` 列，展示在服务状态页「声明了但被忽略」
      一列（Tag + 鼠标悬停出原因）。
      取的是**当前指纹那一行**的 `ignored_fields`，不是历史最新一行——
      最新那行可能是一次被拒的尝试（指纹为空串），它的 ignored 不描述
      现在生效的这份声明。这条有专门的测试钉住。
- [x] 5.4 ~~版本分支 + 保留上一版~~ 解析侧：`SUPPORTED_MANIFEST_VERSIONS` +
      `switch` 按版本分支，`parseV1` 标注「加 v2 时不要改这个函数」，两种文案
      都带支持区间。落库侧：版本不支持走 `reject()`，只写状态列、
      **`manifest` 与指纹一个都不碰**，历史留一条 `applied=0` + 原因。
      反向验证：让失败路径顺带清掉 `manifest` → 2 条断言红
- [x] 5.5 ~~指纹 + 幂等~~ 指纹 6 条归一化规则有断言；落库侧比对目录行的
      `manifestFingerprint`，相同则只刷新成功时间、**连历史记录都不留**——
      每分钟一轮，留记录的话历史表一天多 1440 条，真正的变更会被埋掉。
      反向验证：去掉短路 → 2 条断言红
- [x] 5.6 ~~归属校验~~ `validateOwnership` 复用 `belongsTo`。**两道防线**：
      形状校验拦下带冒号的资源名（第一道），归属校验兜底（第二道，形状规则
      哪天放宽了仍守得住）。9 合法 + 1 越界 → 整份拒绝，有断言
- [x] 5.7 ~~拉取状态在服务状态页展示，且与 health 分开~~
      数据层：`manifest_fetched_at` / `manifest_fingerprint` /
      `manifest_failed_at` / `manifest_error` 四列，成功时清空失败态、失败时
      不动现状。展示：`GET /system/services/manifests`（`platform:service:read`）
      + 服务状态页新增一张「子应用自声明(manifest)」卡片。

      **分成两个接口两块卡片，不是排版偏好。** 一个服务可以 `/health` 200
      得很健康，同时 manifest 拿不到——那是「活着但没自声明」，不是「挂了」。
      生命周期也不同：探测状态在内存 15s 一轮，manifest 在库里 60s 一轮。
      合成一个 blob 迟早有人把两者当一件事看。

      「声明」一列能表达四种状态：有声明 / 有声明·拉取失败（现状故意留着不清）
      / 未声明 / 已停用 / 无 API 根。中间那个最要紧：只看 `hasManifest`
      会把一份半年前的声明当成现状。

      可达性基线因新端点变化：管理员 153→154、运营 129→130（两个持
      `platform:service:read` 的角色各多一个读端点），匿名 58 / C端 42 /
      service token 2 / 超管专属 5 全未动——已逐条核对后写入基线。

      **未验证**：新卡片的视觉渲染没在浏览器里过目（Craco 编译通过、
      5+3 条单测覆盖数据映射且反向验证过判别力，但登录要凭据，没去取）。
- [x] 5.8 ~~决定拉取范围~~ **已拍板：按 `entry_type` 过滤**，只拉
      `embed` / `zone`。零 schema 改动。

      起因（2026-09-07 文档审计时拿开发库核状态发现）：`fetchAll` 拉的是
      「全部 enabled 且有 baseUrl」，把平台自身也拉了进来。`optimus-api` 恒
      `HTTP 404` —— `platform` 命名空间的目录**有意**放在 `platform-permissions`
      包里（api 与 ui 都 import 同一份），走不到 manifest 这条路，所以那是
      **结构性的永久错误**，不是"还没实现"。
      问题不在浪费一次请求，在于**常红的信号等于死信号**：`manifest_error`
      长期躺着三四条，等真正该有声明的子应用坏掉时没人会从噪声里认出来。

      被否的另一案是「加一列显式开关」：显式确实优于推断，也保留了「平台服务
      将来也能声明」的可能，但多一列要维护、多一次 migration，且新接入的子应用
      要记得勾。**已知代价**：一个 `entry_type = none` 的纯 API 子服务（现在
      没有）即使暴露了合法 manifest 也不会被拉——真出现了就把它加进
      `MANIFEST_ENTRY_TYPES`，一行改动。

      **收窄范围还必须清僵尸**（这一步差点漏掉）：旧的 `manifest_error` 不会
      自己消失，会变成一条谁也不再更新的永久红——收窄的全部目的就是消噪，
      留着僵尸等于没收。`clearStaleFailures` 每轮末尾清一次，没有可清时一次写
      都不发生。写在每轮而不是做一次性脚本，因为 `entry_type` 随时能被管理员
      改回来，一次性脚本只能清当时那批。

      真实环境已验：四个 `entry_type=none` 的服务错误已清、不再被请求；
      `demo-activity`(embed) `fp=b01a7709` 与 `partner-service`(embed)
      `fp=f60a3123` 照常；`zone-activity`(zone) 的 `fetch failed` **保留**——
      它在范围内，只是没起进程，那是真信号。
      三条测试，反向验证过：范围恢复成拉全部 → 红；去掉清僵尸 → 红。
      （第一版断言写错过两处：拿 `MANIFEST_PATH` 里的 "optimus" 当判据，
      而那个路径自己就含这个词；用"两列为 null"认清理写，而成功路径也会把
      这两列置 null。都已改成有判别力的写法。）

- [x] 5.9 ~~`zone-activity` 会成为范围内新的结构性 404~~ 选了前者：加
      well-known 路由，让"零权限声明"也有一份显式声明。
      `permissions: {}`（这个 zone 没有任何自己的受权限码保护的接口，
      活动文案走平台的数据集合、报名靠 C 端 token cookie，权限面确实是空）。

      **Next.js 的 `basePath` 是这一步真正的坑，不是"加个文件"那么简单**：
      `zone-activity` 全站 `basePath: "/activity"`，而 manifest 拉取器按
      协议固定拼 `baseUrl + /.well-known/optimus-manifest`（`baseUrl` 是裸
      源站，不含 `/activity`）——两者对不上。`public/` 下的静态文件同样会
      被套上 `/activity` 前缀（实测 `/optimus-manifest.json` 裸路径 404，
      `/activity/optimus-manifest.json` 才 200），所以单纯放一个静态文件
      不够。解法是 `next.config.ts` 的 `rewrites()` 给这一条路径单独标
      `basePath: false` 跳出前缀匹配；Next 16 要求这类跳出去的 rewrite
      destination 必须是带 host 的绝对 URL（试过相对路径直接启动报错
      "Invalid rewrite found"），所以 destination 写成指回自己监听地址、
      **且带着 `/activity` 前缀**的绝对 URL（第一版漏了这个前缀，结果自我
      代理指向了另一个同样 404 的裸路径，教训见 next.config.ts 里的注释）。

      真实环境已验：起 `zone-activity` 进程后 `GET /.well-known/optimus-manifest`
      本地直接 curl 返回 200 + 正确 JSON；等平台 60s 拉取轮询跑过一轮后，
      `service_registry` 的 `zone-activity` 行 `manifest_error` 从
      `fetch failed` 清空为 `NULL`，`manifest_fingerprint` / `manifest_fetched_at`
      正常写入，`manifest` 列存的是 `{"name":"活动中心(zone)","entryType":"zone",
      "permissions":{}}`——5.8 消掉的噪声这次是真的消掉，不是换了个来源。
      顺带确认没有破坏原有路由：`/activity`（页面 + 注册的 health_path）仍
      200，裸根路径 `/` 仍 404（不受这条 rewrite 影响）。
      四道权限护栏复核零漂移（这个改动不碰任何授权数据，只是让一个此前
      恒失败的探针变成真信号）。

## 6. 校验的反向验证（每条都要看见它变红）

- [x] 6.1 ~~判定 + 展示都已验~~ 解析侧：7 个平台裁决字段逐个断言（不进
      `declared` + 进 `ignored` 且原因非空）。展示侧：`listStatus` 三条断言——
      字段与原因都透出、取的是当前指纹那一行而非历史最新一行、没有 manifest
      时是空数组而非 undefined
- [x] 6.2 ~~同 6.1~~ `grants` 在同一组参数化断言里；展示侧的断言直接拿
      `trustLevel` + `grants` 当样例（这两个是最危险的：自称信任级别等于
      自己发信任凭证，自称 grants 等于自己给自己授权）
- [x] 6.3 ~~`pathPrefix: "/"`~~ 有断言钉住它**进 `declared`、不进 `ignored`**。
      这条容易写反成「忽略」——忽略掉的话管理员根本不知道有人想抢根路径
- [x] 6.4 ~~越界整份不生效~~ 9 合法 + 1 越界的断言，反向验证过（放过其余 9 个 → 红）
- [x] 6.5 ~~旧版仍生效~~ 用 `Math.min(...SUPPORTED_MANIFEST_VERSIONS)` 表示旧版，
      加 v2 时这条会自动开始验真正的旧版，不用改测试
- [x] 6.6 ~~不生效 + 文案带支持区间~~ 已验（断言要求 reason 包含 supportedRange，
      否则管理员看到「不支持」也不知道支持到哪）。**「保留上一版」在落库那层已补**：
      版本不支持时只写状态列，断言 `patch` 不含 `manifest` / `manifestFingerprint`
- [x] 6.7 ~~改内容不改 revision~~ 已验；反面（只改 revision 不改内容 → 指纹不变）也验了
- [x] 6.8 ~~内容未变的重复拉取 → 不产生新修订记录~~ 两条断言：
      第二轮返回 `unchanged` 且 `history.insert` 调用次数不变；
      「只改 revision 不改内容」也仍算未变（判等只看指纹，不看子应用自报的号）。
      反向验证：去掉幂等短路 → 这 2 条红。
      真实环境里 dev 库两行历史**指纹相同**，正是「revision 不参与判等」的实证
- [x] 6.9 ~~键序无关~~ 顶层与嵌套各一条断言。**数组保序单列一条**——
      `apiPathPrefixes` 的顺序影响匹配优先级，排序会把一次真实的路由调整变成「无变更」，不产生假变更
- [x] 6.10 ~~超时/离线 → 保留上一版~~ 三条断言（超时 / 5xx / 版本不支持）都要求
      写入的 patch **只含状态列**，`manifest` 与 `manifestFingerprint` 一个都不碰。
      反向验证：让失败路径顺带清掉 manifest → 2 条红。
      真实环境已验：7 个内置服务里 6 个拉不到，全部记下失败且 `manifest` 列为 NULL、
      历史表 0 行——「不生效」不等于「清空」
- [x] 6.11 ~~未登记不拉取~~ `fetchAll` 只查 `{ where: { enabled: true } }`，
      断言 fetch 只被调一次（两行里一行 `enabled=false`）且 where 条件正确。
      反向验证：去掉过滤 → 该条红。
      「未登记」比「已停用」更彻底——目录里没有这一行，循环压根走不到它

## 7. 变更分档生效

- [x] 7.1 ~~展示性变更（菜单标题 / 图标）直接生效~~ 拉取成功时直接更新目录的
      `menuTitle` / `menuIcon`，并由 service-manifest 测试覆盖不进入裁决队列
- [x] 7.2 ~~新增资源~~ 新资源立即进入生效 manifest 与授权汇总，同时在服务状态页产生
      `permissions` 待处理提醒，提示管理员决定哪些角色应获得该资源；新增资源场景已有
      service-manifest 单测覆盖
- [x] 7.3 ~~删除资源~~ manifest 汇总不再返回已删除资源；PermissionModal 把已授予但
      不在当前 catalog 的码作为孤儿码提示并原样保存，专门回归测试已补
- [x] 7.4 ~~`pathPrefix` / `apiPathPrefixes` / `permCode` 变更进入裁决队列~~
      变更保存在 `manifest_pending*` 字段，线上登记字段保持旧值
- [x] 7.5 ~~按 1.2 的结论实现裁决界面~~ 服务状态页展示待裁决字段，并提供批准/拒绝
      操作；批准后才更新线上路由/入口权限字段

## 8. partner-service 走通全链路

- [x] 8.1 ~~在 `partner-service` 里写 manifest~~
      `packages/partner-service/src/optimus-manifest.json`：3 个资源与动作、
      探测路径、`apiPathPrefixes`、embed 入口。只写自声明字段。
      **形态选 JSON 而不是 `defineCatalog`**——manifest 最终要经 HTTP 以 JSON
      被拉取，源文件就该是 JSON，而且这样 `perm-sync` 零构建即可对账
      （`kind: "manifest"`），CI 不必为读三个资源名去构建整个 NestJS 应用外加 Vite。
      对账四条反向验证：删动作→缺声明、加假动作→多声明、标反 source→来源不符、
      清空 permissions→3 条缺声明（这条防「命名空间被静默跳过」的假绿）。
      > 注意：dev 库里 partner-service 的登记行**早于种子**，`INSERT IGNORE`
      > 没覆盖它，所以 `api_path_prefixes` 在 dev 库是 NULL 而种子里有三个前缀。
      > manifest 按种子写（种子进版本库）。这条差异会在组 5 落库时被拉平
- [x] 8.2 ~~暴露 manifest 端点~~ `partner-service/src/manifest.controller.ts`，
      `GET /.well-known/optimus-manifest`，`@AllowAnonymous()`——里面不含凭据，
      敏感度与 `/health` 同一档；要求带 service token 会让三方团队为了被拉取
      先申请凭据，而拉取模式的全部好处就是零凭据接入。
      **原样吐出不做加工**：平台自己过滤平台裁决字段并把被忽略项列给管理员；
      子应用先删一遍反而有害（作者以为生效了，管理员也看不到有人想声明 trustLevel）。
      用 `import` + `resolveJsonModule` 而不是 `fs.readFileSync`：后者要算相对 dist
      的路径，而 `nest build` 不搬非 TS 文件——那种缺失只在生产镜像里才暴露。
      **已实测 tsc 会把 JSON emit 进 outDir**
- [x] 8.3 ~~落库与历史已实测~~：partner-service 真起进程，平台 60s 轮询拉到，
      `manifest_version=1`、指纹 `f60a3123…`、`manifest_fetched_at` 有值、
      失败态被清空；落库的 `manifest` 恰好 10 个自声明字段（`$comment` 与
      `revision` 正确丢弃）；历史一行 `applied=1` 带 source URL。
      「被忽略字段在服务详情里列给管理员」已随 5.3 / 5.7 完成：服务状态页单独
      展示字段与忽略原因，并由 `service-manifest.service.spec.ts` 覆盖当前生效指纹
      与失败尝试的区别。
- [x] 8.4 ~~`perm-snapshot --check`~~ **它红了，而且应该红**——新增的 manifest 端点是
      `@AllowAnonymous`，匿名通道 57→58。这正是两个提交前加匿名通道的理由：
      新增一个公开接口不该是静默的。
      差异只有一条「多了 `partner-service GET /.well-known/optimus-manifest`」、
      **无任何「少了」、六条角色通道全绿**，核对后重切基线。
      （我一开始在这条任务里写的是「基线未变」,那是未经验证的推断——
      扫描器是扫 partner-service 的,新增匿名端点必然进通道）

## 9. 授权界面改数据源

- [x] 9.1 ~~新增后端接口：返回「平台声明 + 各子应用 manifest」的汇总资源清单~~
      `GET /role/grantable-catalog`（`platform:permission:write`，与保存权限
      同一个码——能看清单与能保存是同一件事的两半）。
      `RoleService.grantableCatalog()`：`Object.entries(PLATFORM_CATALOG)` +
      `ServiceManifestService.listStatus().resources`（不重新解析 manifest，
      复用服务状态页那份逻辑）。`optimus-api` 新增依赖
      `@optimus/platform-permissions`（此前只在注释里说"api 与 ui 都 import"，
      实际一直没人真的 import 过）。`dynamic` 由命名空间算（`!= platform`），
      比旧的"这条菜单是不是动态生成的"更准。
      **真实环境验证**（`NestFactory.createApplicationContext` 起完整 DI 容器，
      连真实 dev 库）：23 条 = 19 platform + 4 子应用。
      `partner-service:cache`、`partner-service:external-task`、
      `demo-activity:app` ——**以前在授权界面完全不可见、只能当孤儿码**的
      三个资源——现在都带着正确的 purpose 出现。
      可达性基线：管理员 154→155（只有持 `platform:permission:*` 的角色，
      即仅管理员，多这一个读端点），运营/匿名/C端/service/超管专属七条通道
      分毫未动，逐条核对后写入。
- [x] 9.2 ~~`getGrantableCodes()` 改读该接口~~ `constants/routes.js` 新增
      `apis/permission.js` 的 `getGrantableCatalog()`（api 层拉取失败已在
      那一层兜底返回 `[]`，不是本函数的责任）。**`pages` 仍由菜单反查得出**
      并叠加在后端条目上——"这个资源解锁哪些当前管理端页面"是纯 UI 概念，
      后端不该知道。用 `_fromCatalog` 内部标记区分两种 `dynamic` 来源，
      防止菜单侧的旧判据覆盖后端按命名空间算出的权威值（有专门测试钉住这条，
      不是理论风险——起因是两种信号语义不同：一个来自路由结构，一个来自
      命名空间归属，混在一起迟早在某个边界情形上打架）。
      旧的硬编码过渡措施 `PAGELESS_RESOURCES`（只覆盖 `platform:permission`
      一条）已删——它要解决的问题现在由后端目录整体覆盖，不再需要在前端
      单独维护一份补丁清单。
- [x] 9.3 ~~界面展示每个资源的用途描述~~ `PermissionModal.jsx`：`purpose` 与
      `pages` 独立展示、都在都显示（`purpose · 可进入：pages`）。原来"没页面
      就退回一句手写说明"的分支不再需要——那句说明现在本就来自目录。
- [x] 9.4 ~~回归两条既有测试~~ 单测覆盖（`PermissionModal.grantable.test.jsx`）：
      三档正确回填（`platform:content:*` → 显示"读写"）、打开不改直接保存
      码集合不变（钉住的是**语义**不变——落码规则是"读写"档一律写回资源级
      通配 `ns:res:*`，不是原样保留持有的具体动作字符串，这是既有设计不是
      本次的回归目标；第一版断言直接比对原字符串，被这条既有语义绊了一次，
      已改用与种子数据形态一致的 `:*` 码重新验证）。
- [x] 9.5 ~~验证子应用资源可授权~~ 临时只读/读写角色真实登录 partner-service：
      只读 GET 200、POST 写操作 403；读写 GET 200、写操作通过权限门后进入业务层
      （缺失对象返回 201/业务结果），验证账号已清理
      **数据路径已用真实 DI 容器 + 真实 dev 库验证过**（见 9.1），单测覆盖了
      展示与保存逻辑；**浏览器登录点击验证未做**——需要一个真实账号的密码，
      这个不去猜测或获取。
- [x] 9.6 ~~验证服务停用后其码不消失~~ 临时停用 partner-service，真实调用
      `grantable-catalog` 仍返回 partner/cache 资源，随后恢复启用状态并清理验证账号
      `grantableCatalog` 有单测钉住"停用服务的资源仍出现在清单里"
      （`listStatus()` 本就不按 `enabled` 过滤，与 `grantableNamespaces` 用
      `list()` 全量同一个理由）；**浏览器实际停用一个服务、看提示是否出现**
      未做，理由同 9.5。

## 10. 清单降级

- [x] 10.1 ~~`permissions.registry.json` 只留 `namespaces` 与无代码资源例外~~
      已移除重复的 `resources[]/owners[]`，保留 namespace owner 与 exceptions
- [x] 10.2 ~~登记层改为对账应用声明~~ `check-perm-codes.mjs` 现在对账
      platform-permissions / 子应用 manifest，registry 不再重复资源事实
- [x] 10.3 ~~验证声明资源约束仍被拦~~ 临时加入未声明 resource 时检查失败，恢复后通过；
      多模块共用资源由同一 catalog/manifest 声明确认
- [x] 10.4 ~~更新文件顶部说明~~ registry 顶部已说明 namespace / exception 的边界

## 11. 修掉 admin-embed 的装饰性 version

- [x] 11.1 ~~基座 `IframeApp/index.jsx` 真的校验 `optimus:ready` 的 `version`~~
      基座只接受支持列表中的版本
- [x] 11.2 ~~版本不支持时给出明确错误，而非静默握手~~ 通过 `optimus:error` 返回
      支持范围，子应用 SDK 会 reject 握手 Promise
- [x] 11.3 ~~补一条测试：旧 version 的子应用仍能握手成功~~ v1 保留并有 UI 单测，
      未知 v2 被拒绝

## 12. 收口

- [x] 12.1 ~~`PERMISSION_MODEL.html` §00 图 6~~ 已更新为权限数据闭环完成、manifest
      裁决与版本校验仍在进行
- [x] 12.2 ~~`PERMISSION_MODEL.html` §15~~ 已更新第四期实际完成项与剩余项
- [x] 12.3 ~~`PERMISSION_GUIDE.html`~~ 已补充子应用 manifest 资源进入授权界面的说明
- [x] 12.4 ~~回填 OQ3~~ `permission-model-gaps/design.md` 已写明：动作集合来自权限目录，
      并标明本变更是缺口 ① 的**前置**（次序不能反——拿扫描结果当权威会重蹈
      `POST /backups/trigger` 那个洞）
- [x] 12.5 ~~`CLAUDE.md`~~ 已包含第五条 manifest 自声明链路
- [x] 12.6 ~~`THIRD_PARTY_ONBOARDING.md`~~ 已补 manifest 接入检查项
- [x] 12.7 ~~最终护栏检查~~ `perm-snapshot --check`、`check:perm-codes`、
      `perm:sync --check` 全绿；manifest 裁决端点带来的管理员/运营基线增量已核对，
      其他五类通道无漂移
