## 1. order-service 追平 builtin-subapps 自治程度

- [x] 1.1 撤销范围不足的 `ensureEntityTables()` 改动（见 design.md"范围调整
      记录"，该方案前提已被证明是错的，MySQL 生产环境启动问题移出本次范围）
- [x] 1.2 `builtin-subapps.config.ts` 新增 order-service 条目
      （`baseUrl: process.env.ORDER_SERVICE_BASE_URL || "http://localhost:8104"`，
      对齐另外两项的写法）
- [x] 1.3 新增 `packages/order-service/src/install/entities/service-install.entity.ts`
      + `install.controller.ts`，参照 `packages/partner-service/src/install/`
      的实现（幂等标记、`@AllowAnonymous("internal")`、吞掉主键冲突错误）
- [x] 1.4 `order-service/src/app.module.ts` 注册新增的 entity 和 controller
- [x] 1.5 `order-service/src/optimus-manifest.json` 补
      `"install": { "required": true, "version": 1 }`
- [x] 1.6 修正 `seed-definitions.ts` 里关于 order-service 未接入 manifest
      拉取的错误注释，改为准确描述（`fetchAll()` 的 `entryType IN
      ('embed','zone')` 条件会覆盖它）

## 2. 已知问题记录（不擅自修改代码，只记录）

- [x] 2.1 在 `TASKS.md` 记录 order-service 角色 2 权限不对称的发现（缺
      `order:write`/`product:read`/`product:write`），说明对比依据（仓库
      其它模块角色 2 权限几乎全部 read/write 成对），标注为待用户决策
- [x] 2.2 在 `TASKS.md` 记录三个微服务缺独立 README 的发现，标注为待评估
      是否纳入本次范围
- [x] 2.3 在 `TASKS.md` 记录 MySQL 生产环境全新空库启动失败问题（见
      design.md"范围调整记录"的完整根因分析），标注为需要独立 spec 处理，
      不在本次范围内
- [x] 2.4（新发现，端到端验证时补记）在 `TASKS.md` 记录三个问题：①
      `scope`/`gatewayTargets` 是平台裁决字段，manifest 协议不会自动填充，
      新环境走完 setup 后三个内置微服务默认都不出现在管理端菜单，需管理员
      手动登记；② `ServiceRegistryService.upsert()` 对 `entryType` 等六个
      字段的省略处理与 `scope` 等四个字段不一致，partial PUT 会静默清空
      manifest 已生效的字段（实际消费方 optimus-ui 表单全量回填未触发，
      但脚本化调用会踩到）；③ `ensureBuiltinSubappsRegistered()`（应用
      bootstrap 时机）与 `serviceRegistrySeed`（setup 时机）之间存在理论
      竞态窗口，可能导致种子数据的 `scope`/`gatewayTargets` 被跳过写入。
      三项均标注为待架构决策，不擅自改

## 3. 验证闭环（仅 SQLite 环境，MySQL 环境验证移出本次范围）

- [x] 3.1 4 个后端服务（optimus-api/order-service/partner-service/
      marketing-service）+ optimus-ui 全部构建成功
- [x] 3.2 全量单测跑绿（含新增的 install 相关测试）：optimus-api 49
      套件/492 测试、order-service 9 套件/38 测试（含新增 install 测试）、
      partner-service 14 套件/128 测试、marketing-service 2 套件/30 测试、
      optimus-ui 17 套件/154 测试，合计 842 测试全绿
- [x] 3.3 SQLite 零配置环境重新走一次完整链路：起 4 个服务（临时端口
      18084/18089/18090/18091，独立 sqlite 文件）→ 真实
      `/api/setup/initialize`（返回 3 个 builtinSubapps 均 `status:"ok"`）
      → 真实登录 → 确认 3 个内置服务 `installStatus` 均为 `installed`
      （order-service 从 `not_declared` 修复为 `installed`，验证通过）→
      approve manifest 后 `entryType` 从 `none` 提升为 `embed` → 手动补齐
      `scope`/`gatewayTargets`（对齐真实 UI 表单会发送的完整字段）后
      `/api/system/services/entries` 正确返回 order-service 的
      `embedUrl: http://localhost:8084/admin/order/` → 经 Gateway 请求
      `/admin/order/` 返回 200。验证完毕已清理临时进程与 sqlite 文件
- [x] 3.4 `check:perm-sync`/`check:perm-codes`/`check:sdk-usage` 全部通过

## 4. 收尾

- [x] 4.1 根据 3.1-3.4 的真实结果发现 2.4 记录的三个新问题，均为架构层面
      的设计决策问题（不是简单代码缺陷），已按"记录不擅自改"原则处理，
      不在本次迭代内修正
- [x] 4.2 更新本变更 tasks.md 各项真实完成状态（本次编辑）
- [x] 4.3 同步更新 `openspec/changes/extract-order-service/tasks.md`
      （order-service 相关缺口修复后对应任务状态）
- [x] 4.4 提交代码，保留完整验证证据（每步验证的真实输出，不是断言"应该
      没问题"）

## 5. 用户真机验证后要求实际修复 2.4 记录的三个问题（2026-09-21 追加）

用户真实起 4 个服务走完 setup 后确认菜单缺口仍然存在，明确要求实际修复
打通业务闭环，不再停留在"记录待决策"。

- [x] 5.1 `builtin-subapps.config.ts` 扩展 `scope`/`menuTitle`/`menuIcon`/
      `permCode`/`permCodes`/`gatewayTargets`（值与各服务自己的
      `optimus-manifest.json` 一致），解决 2.4①
- [x] 5.2 `ensureBuiltinSubappsRegistered()` 插入占位行时带上这些字段，
      `entryType` 直接落 `"embed"`（与自己 manifest 声明一致，不触发
      REVIEW_FIELDS 待审批变更；不影响第三方/动态接入服务仍从 `"none"`
      起步走审批流程）
- [x] 5.3 删除 `seed-definitions.ts` 里 order-service 冗余种子行（bootstrap
      必然抢先，该行从写下起就是死数据），三个内置微服务统一交给
      `builtin-subapps.config.ts` 声明，解决 2.4③ 的竞态根因（消除竞态的
      一方，而不是给另一方加锁）
- [x] 5.4 `ServiceRegistryService.upsert()` 六个字段的省略处理改为回退到
      `existing`，解决 2.4②；连带修复 zone `pathPrefix` 冲突检查省略
      `entryType` 时失效的牵连问题
- [x] 5.5 新增 6 个针对性单测（`service-registry.spec.ts`）+ 更新
      `builtin-subapps-registration.property.spec.ts` 的断言
- [x] 5.6 全量测试/perm-sync/perm-codes/sdk-usage/seed-fixture-sync 全部
      通过：optimus-api 498、order-service 38、partner-service 128、
      marketing-service 30、optimus-ui 154，合计 848
- [x] 5.7 真实端到端验证发现并修复第四个问题（环境配置缺口，非代码缺陷）：
      `scope` 一旦非空，manifest 拉取会改走 Gateway 签名的 internal plane，
      而三个微服务本机均无真实 `.env`（`SERVICE_TOKEN_SECRET` 为
      `undefined`），签名验证必然失败（`HTTP 401`）。用
      `deriveServiceSecret` 派生出三个服务各自的密钥并创建 `.env` 文件
      （已确认被 gitignore 覆盖）
- [x] 5.8 清空全部本机 sqlite 数据，真实起 4 个服务（默认端口/默认配置），
      全新数据库走完整 `/api/setup/initialize` → 登录 → `GET
      /api/system/services/entries`：三个内置微服务全部自动出现，
      `embedUrl` 正确指向 Gateway 路由，经 Gateway 访问三个 embed 页面均
      返回 200，全程不需要任何管理员手动操作。DB 确认 `install_status`
      为 `installed`、`manifest_fetched_at` 有值且无 `manifest_error`
- [x] 5.9 更新 `TASKS.md` 记录本轮修复的完整根因与验证结果
