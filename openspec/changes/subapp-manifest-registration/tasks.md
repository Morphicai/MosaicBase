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

- [ ] 5.1 migration：服务目录加 `manifest` JSON 字段与拉取状态字段；
      新增 manifest 历史表（指纹 / 时间 / 来源 / 生效与否）。**不复用 `grants`**
- [ ] 5.2 实现按固定路径拉取；**拉不到不影响任何现状**，没有 manifest 的服务照常工作
- [~] 5.3 **判定部分已实现**（`manifest.parser.ts` 的 `PLATFORM_ADJUDICATED`：
      7 个字段各带一句原因，解析时进 `ignored[]`）。**服务详情页展示还没做**——
      没有展示等于子应用作者永远以为自己配生效了，这条不算完
- [~] 5.4 **解析部分已实现**：`SUPPORTED_MANIFEST_VERSIONS` + `switch` 按版本分支，
      `parseV1` 标注「加 v2 时不要改这个函数」。高版本给「不受支持（当前支持 N）」、
      低版本给「过旧」，两种文案都带支持区间。**「保留上一版」在落库那层**，未做
- [~] 5.5 **指纹已实现**（6 条归一化规则全部有断言）。**幂等在落库那层**，未做
- [x] 5.6 ~~归属校验~~ `validateOwnership` 复用 `belongsTo`。**两道防线**：
      形状校验拦下带冒号的资源名（第一道），归属校验兜底（第二道，形状规则
      哪天放宽了仍守得住）。9 合法 + 1 越界 → 整份拒绝，有断言
- [ ] 5.7 实现拉取状态：上次成功时间 / 当前生效指纹 / 最近失败原因，
      在服务状态页展示，且与 health 状态分开

## 6. 校验的反向验证（每条都要看见它变红）

- [~] 6.1 判定已验（7 个平台裁决字段逐个断言：不进 `declared` + 进 `ignored` 且原因非空）。
      **服务详情页那半没做**
- [~] 6.2 同 6.1，`grants` 在同一组参数化断言里
- [x] 6.3 ~~`pathPrefix: "/"`~~ 有断言钉住它**进 `declared`、不进 `ignored`**。
      这条容易写反成「忽略」——忽略掉的话管理员根本不知道有人想抢根路径
- [x] 6.4 ~~越界整份不生效~~ 9 合法 + 1 越界的断言，反向验证过（放过其余 9 个 → 红）
- [x] 6.5 ~~旧版仍生效~~ 用 `Math.min(...SUPPORTED_MANIFEST_VERSIONS)` 表示旧版，
      加 v2 时这条会自动开始验真正的旧版，不用改测试
- [~] 6.6 「不生效 + 文案带支持区间」已验（断言要求 reason 包含 supportedRange，
      否则管理员看到「不支持」也不知道支持到哪）。**「保留上一版」在落库那层**
- [x] 6.7 ~~改内容不改 revision~~ 已验；反面（只改 revision 不改内容 → 指纹不变）也验了
- [ ] 6.8 内容未变的重复拉取 → 不产生新修订记录
- [x] 6.9 ~~键序无关~~ 顶层与嵌套各一条断言。**数组保序单列一条**——
      `apiPathPrefixes` 的顺序影响匹配优先级，排序会把一次真实的路由调整变成「无变更」，不产生假变更
- [ ] 6.10 拉取超时 / 子应用离线 → 保留上一个生效 manifest，状态标记失败
- [ ] 6.11 未被登记的服务即使暴露合法 manifest → 平台不拉取、不接入

## 7. 变更分档生效

- [ ] 7.1 展示性变更（菜单标题 / 图标）直接生效
- [ ] 7.2 新增资源：生效并产生"哪些角色该获得它"的待决事项
- [ ] 7.3 删除资源：从授权界面可选项移除，已授予的码保留并提示
- [ ] 7.4 `pathPrefix` / `apiPathPrefixes` / `permCode` 变更进入裁决队列
- [ ] 7.5 按 1.2 的结论实现裁决界面

## 8. partner-service 走通全链路

- [ ] 8.1 在 `partner-service` 里写 manifest（含 3 个资源与动作、路由前缀、探测路径）
- [ ] 8.2 在约定路径上暴露 manifest 端点
- [ ] 8.3 确认 manifest 落库、历史留一条、被忽略字段在服务详情里列给管理员
- [ ] 8.4 跑 `perm-snapshot --check`：仍必须绿

## 9. 授权界面改数据源

- [ ] 9.1 新增后端接口：返回「平台声明 + 各子应用 manifest」的汇总资源清单（含 purpose）
- [ ] 9.2 `getGrantableCodes()` 改读该接口，取代从前端静态菜单树推导
- [ ] 9.3 界面展示每个资源的用途描述
- [ ] 9.4 回归两条既有测试：三档正确回填、「打开不改直接保存权限不变」
- [ ] 9.5 验证子应用资源可授权：给一个角色配 `partner-service:partner` 只读，
      实际登录确认能看不能改
- [ ] 9.6 验证服务停用后其码不消失：停用该服务，确认已授予的码原样保留并有提示

## 10. 清单降级

- [ ] 10.1 `permissions.registry.json` 只留 `namespaces`（归属）与无代码资源的例外
- [ ] 10.2 `check-perm-codes.mjs` 的登记层改为对账声明，而非对账该文件的 `resources[]`
- [ ] 10.3 验证撞名仍被拦：两个模块声明同一资源且未显式共用，确认报错
- [ ] 10.4 更新文件顶部说明：这里现在只管什么、其余去哪看

## 11. 修掉 admin-embed 的装饰性 version

- [ ] 11.1 基座 `IframeApp/index.jsx` 真的校验 `optimus:ready` 的 `version`
- [ ] 11.2 版本不支持时给出明确错误，而非静默握手
- [ ] 11.3 补一条测试：旧 version 的子应用仍能握手成功

## 12. 收口

- [ ] 12.1 `PERMISSION_MODEL.html` §00 **图 6**（`permission-delegation` 插了一张图，
      原图 5 已顺延）：把「② 子应用还不能真正自己声明」移出「在做」
- [ ] 12.2 `PERMISSION_MODEL.html` §15：第四期「子应用声明 + 自动发现」已被本变更吃掉，更新
- [ ] 12.3 `PERMISSION_GUIDE.html`（面向运营）：补子应用资源如何出现在授权界面
- [x] 12.4 ~~回填 OQ3~~ `permission-model-gaps/design.md` 已写明：动作集合来自权限目录，
      并标明本变更是缺口 ① 的**前置**（次序不能反——拿扫描结果当权威会重蹈
      `POST /backups/trigger` 那个洞）
- [ ] 12.5 `CLAUDE.md` 的「微服务基建四条主链路」补上 manifest 注册这条
- [ ] 12.6 `THIRD_PARTY_ONBOARDING.md`：三方接入清单加 manifest 一节
- [ ] 12.7 最终 `perm-snapshot --check` + `check:perm-codes` + `perm:sync --check` 全绿
