# 仓库连接 MCP 管理验证

## 本地证据

- Core 部署、MCP、服务目录、迁移和 OAuth 相关测试：102 个 suite、764 个测试通过；随后补充 OAuth 授权撤销校验，仓库管理专项 9 个测试通过，生产源码 TypeScript 检查通过。
- Admin 测试：107 项通过，TypeScript 检查通过。隔离镜像曾验证 GitHub Manifest 表单的 GitHub 目标及 CSP、凭据页面的过期响应；最终镜像需重新验收。
- 临时 PostgreSQL 15 空库：迁移 `RepositoryManagementCommand1798300000000` 执行、回滚、再次执行通过，两个表存在。SQLite 已在管理服务集成测试中与既有迁移一起执行。
- `pnpm check:docs`、`openspec validate manage-repository-connections-via-mcp --strict`、`git diff --check` 通过。OpenSpec 提示依赖的 onboarding 主规范尚不存在，因此现在不能归档该变更。
- dev 已发布 `2b4f650d-repo-mgmt-60784e26b0da`（镜像 ID `sha256:1c517e895446c19225daf1c4fa494c8554ab0567880ee41dbeb0fc8aac3f7085`），备份 `<internal evidence path>`；五个应用服务和原 PostgreSQL 健康，新迁移执行一次，首页、marketing 和 Blog 返回 200。
- 真实 MCP read/write/approve 授权下，正式连接 `morphicai-org` 返回 READY，正式仓库 refresh 及相同命令重放通过；连接管理工具对无 bootstrap 的授权隐藏，直接调用返回 `INSUFFICIENT_SCOPE`。原 bootstrap 授权失效后，用户在 Edge 完成四项 scope 合并授权；真实连接管理 `probe` 返回 `IDENTITY_VERIFIED`，相同命令重放通过。
- 发布后 MCP 回读应用 `4` 的 deployment `13` 仍为 commit `852049ff847375f5a6007e44415093581ae00ca4`，已批准路径 `/marketing/*` 和名称 Mosaic Base 保持不变。
- 对未知结果的命令不重复执行；并发超时不覆盖仍在运行的命令。仓库命令重放重新检查当前 operator 和 namespace。浏览器登记重新检查发起用户、客户端和 OAuth bootstrap 授权状态。

## 2026-12-14 隔离 dev 验收

- 使用独立私有测试仓库 `Morphicai/mosaic-dev-management-acceptance-20261214`（GitHub ID `1495617326`）和单独只读 Deploy Key。存在拉取授权时解绑返回 `MANAGED_REPOSITORY_IN_USE`；`revoke-grant` 成功且相同命令重放，GitHub 侧确认测试 Key 已移除，正式营销仓库 Key 仍为只读；之后解绑和同命令重放成功。新命令重绑暴露旧回执占位问题，修复的真实 dev 重绑复验尚待最终候选发布。
- 独立 Admin 浏览器会话已验证测试应用 `7` 的非默认分支注册、显示名覆盖及恢复、手动来源增改删、测试 Target `2` 创建和改名；过期 SHA 预检被拒绝，模拟预检失败时不能部署且可重试。声明同步后测试部署健康；模拟浏览器响应丢失后使用原命令恢复同一部署，供应商只新增一次任务；故意构建失败保留上一健康记录，修复后再次健康。以上不代表后续修复已完成真实浏览器复验。
- 真实验收发现跨 Target 显示 SHA、草稿和预检恢复、Target 凭据引用碰撞及重绑并发问题。对应修复尚未发布。隔离 PostgreSQL 15 实测 Target 并发 5/5、同命令重绑 1/1（按测试连接 PID 核对锁等待）；SQLite/PostgreSQL 凭据引用迁移 8/8（含部分和表达式索引反例）；隔离 MySQL 8 验证真实 mysql2 唯一冲突分类、迁移执行与回滚、不同及同名 Target 并发。Admin 最新本地测试 138/138，Core 生产源码和 Admin 类型检查通过。
- 完整 Core 测试原始结果为 245 套件通过、1 失败、3 跳过，失败原因是测试夹具对两个 Target 使用相同凭据引用；已改成独立引用，相关 SQLite 套件单独复跑 10/10 通过。不能把此结果表述为重新运行后的全量通过。
- Coolify 4.7.10 的部署 API 不提供按 commit SHA 入队参数。Core 会在提交前检查期望 SHA、收到回执后核对实际 SHA，但分支可在两者之间推进；不能声称供应商构建已按 SHA 锁定。

## 最终候选发布前的待办

- 最终候选发布后重验测试仓库重新绑定、Admin 修复与正式应用基线，再按精确 ID 清理本次仓库、授权、测试应用、Target 和供应商资源。
- Admin 部署预检复核发现原版本没有把预检 SHA 传入 Core，且预检失败时没有阻止部署。修复已发布为 `2b4f650d-precheck-50847b73f043`（`sha256:6e831fb7c3f70f276107487fbd272475a028735f16694052054499e48a12cea2`），备份 `<internal evidence path>`。108 项 Admin 测试、Core 控制器与 41 项部署编排测试通过；隔离镜像完成模块和页面渲染检查。部署后健康检查、正式应用和 MCP probe/重放再次通过；该版随后完成了上列隔离 Admin 浏览器验收，新修复仍待最终候选复验。
- 上游 onboarding 和 delivery 变更完成后，按依赖顺序同步规范并归档。本次不能把本地 fake Provider、构建或隔离测试当作真实供应商验收。

## 2026-12-14 继续复核

- 本地 Core 全量回归 `pnpm --filter @mosaic-base/core test`：246 个 suite 通过、3 个跳过；1845 项通过、27 项跳过。运行期间后续又修改了过期链接与命令冲突处理；针对最终版本重跑 GitHub App 和仓库管理两个 suite，共 41 项通过，不能将此记录当成修改后重新全量运行。
- Admin 全量测试 139 项通过。GitHub Manifest 已过期的创建票据返回 410 和 `SETUP_FLOW_EXPIRED`，Admin 以中英文提示通过 `deploy_get_setup` 刷新；不推进流程或向页面暴露票据。
- 仓库管理命令的数据库插入失败仅在精确识别命令表唯一约束冲突时映射为 `SETUP_COMMAND_IN_PROGRESS`；无关数据库错误原样传播。测试含 SQLite 真实约束和 PostgreSQL/MySQL 错误分类模拟，不将模拟当作真实数据库验收。
- 命令迁移专项增加完整既有 SQLite schema 上的升级、重复执行、回滚和重执行，并确认原用户数据未变；两项迁移测试通过。表定义以内联的静态 portable table 定义随迁移保存。
- `pnpm check:docs` 原因工作树大规模临时文件枚举触发 `ENOBUFS`。检查器已限定维护文档的 Git 路径并提高缓冲区；标准命令检查 357 篇文档和 1368 个引用通过，8 项检查器测试通过。
- 候选 `2b4f650d-final-6857c5f296b1` 的 Docker 镜像构建完成，ID `sha256:ce685faf9e9603978ece218545b978c802f6a186c0612197c8c51318cf2145f7`；随后因 dev 空间紧张中止镜像额外归档（退出 143，归档不完整），镜像由 `mosaic-candidate-hold-6857c5f296b1` 保留。该镜像早于本节修复，未发布，不能用于最终验收。
- 独立审核发现原 onboarding 验收脚本没有可直接运行的完整 fake Provider fixture，连接详情的安全字段扫描也存在误判。扫描已修正并通过定向测试；新增 `node scripts/verify-repository-management-local.mjs`，在一次性本地 SQLite、回环 Core/Admin 和 fake Gitea 上通过官方 OAuth/MCP client 验证三个管理工具：连接详情脱敏、probe 和重放、仓库更新和重放，供应商只收到一次 PATCH。该隔离运行由脚本完成 Consent，不代表真实用户授权或真实供应商验收；生产源码构建仍需以最终候选核对。
- 补充仓库授权撤销未确认、token 登记归属与过期、GitHub enable 恢复结果和作用域拒绝测试；仓库管理与 OAuth 相关两个 suite 共 40 项通过。GitHub 恢复的供应商响应为测试 mock，不替代真实 GitHub 复验。

- Admin GitHub Manifest BFF 无会话拒绝请求并且不访问 Core；新增用例与相关仓库管理测试共 53 项通过。
- dev 空间清理仅覆盖用户批准的 BuildKit 缓存 `cyerjkor7xnly8n3le1wr2dgw` 和中断的候选归档；未清理运行镜像、数据库或有效备份。
- 最新复核中 `openspec validate manage-repository-connections-via-mcp --strict`、`git diff --check` 通过；另对 98 个相关未跟踪文件执行 `git diff --no-index --check`，无空白问题。onboarding 主规范缺失的归档提示仍然存在。

- 最终源码快照含 2714 个文件，清单 SHA-256 为 `f354ca5a7473f0304a1727b7391871efc1f1b4e2d913e62f0bb33183d04fccb8`。首次构建结束后镜像在发布前已无法查询。使用同一快照重建成功，镜像 `2b4f650d-final-f354ca5a7473` 的 ID 为 `sha256:5ca89a986313503d68fabd5c3d14d5221e8758d1579433b71d9729ca8ef39223`，由专用容器持有。已校验镜像 ID、源码清单标签和发布脚本。

- 最终镜像已发布到 Morphix dev。隔离容器验证 Core 模块加载、Admin 入口渲染和 GitHub Manifest 表单，随后校验 Compose、JWKS 和两份 PostgreSQL 备份，路径为 `<internal evidence path>`。五个应用容器和原 PostgreSQL 容器健康，`DeployTargetCredentialRefUnique1798400000000` 在原数据库执行一次。首页、Core health、marketing 页面和样式、Blog 列表与详情、Admin 登录页均返回 HTTP 200。

- 最终镜像发布后通过真实 OAuth 与 MCP 复验。连接详情为 READY，probe 返回 `IDENTITY_VERIFIED`（命令 `ab4cf9ed-1060-4726-be3e-2ee763afba60`）且重放一致。隔离仓 refresh（命令 `7195e133-fabc-4112-9d5f-d795e41fcbd6`）及重放通过，仍被测试应用和拉取授权引用时，解绑返回 `MANAGED_REPOSITORY_IN_USE`。应用 4 的部署 13 健康，运行 SHA 为 `852049ff847375f5a6007e44415093581ae00ca4`，批准路径为 `/marketing/*`。Mosaic Base 项目台账已更新至 v19，状态为进行中。

## 最终镜像的真实浏览器复验

- 使用独立 Chromium 会话和 dev 专用身份在最终镜像 `2b4f650d-final-f354ca5a7473` 完成 5 项交互。应用 7 的详情正常显示；从仓库页返回时恢复注册草稿中的仓库与分支，并要求重新确认；Target 2 当时无部署记录，不显示 Target 1 的健康 SHA；模拟分支预检 HTTP 503 时按钮禁用，用户重试收到真实 HTTP 200 和 SHA `18d08f688d12d18538bacd92ea9d7c9c6af84094`；携带过期声明摘要的源站请求由真实 Core 拒绝（409 `DEPLOY_CONFIGURATION_CHANGED`），重新读取声明后源站预检 200。浏览器验收中的写请求数为 0。

- 真实 GitHub 仓 `Morphicai/mosaic-dev-management-acceptance-20261214`（ID `1495617326`）完成解绑保护、撤销、解绑和重绑。引用尚在时返回 `MANAGED_REPOSITORY_IN_USE`。撤销命令 `5fc0ce01-1eee-4084-8b65-66d98766f258` 及重放确认 grant `6d7f45cc-31e9-436b-adf9-aca2b72221a9` 已撤销，GitHub 实际移除试验 Key `173124064`，正式仓只读 Key `173044967` 保持可读。在精确删除测试应用 7 后，解绑命令 `9419afd3-a60d-435a-9718-78a833dd5830` 及重放成功，GitHub 仓库仍存在。新命令 `311df518-54d6-4438-ab32-aa1e461ba11d` 成功重绑原绑定 ID `5a9dafbe-5056-493e-ab62-3886970a9bed`，并验证重放。原测试 Coolify 应用 `dkwfknf2jqwut2uoj9kjx4qb` 按 UUID、仓库和分支复核并删除，已回读 HTTP 404。

- 清理完成项。测试应用 8、独立 Target 2、两条测试仓绑定及只读 Key 173151988 已移除。归档本次 Mosaic GitHub 连接 f1fa9f94-b8aa-4b65-a9e8-ac4d8f1cd88b（命令 e6892038-7433-482f-b417-406b79f700a8）。Coolify 测试应用 at3iprnnr5hh202fnybi7gnz 删除后回读 HTTP 404。MCP 核对正式应用 4 的部署 13、SHA、批准路由及正式 Deploy Key。GitHub 测试仓删除 API 返回 403 后，用户通过 GitHub 确认已清理测试 App、安装和仓库，API 回读 App 与仓库均为 HTTP 404。清理后首页、marketing 与 Blog 均返回 HTTP 200。

## 交付收尾

- Morphix dev 已验收仓库连接与托管仓库分开管理、MCP 仓库管理，以及 Admin 应用和部署目标改名。GitHub 在 dev 完成私有仓交付和撤权恢复。Gitea 在本地隔离环境完成真实 Coolify 构建、Portal 发布及撤权阻断。验收覆盖经 Admin 或 MCP 显式提交的部署。
- 收尾复核时，dev 首页、`/marketing` 和 `/blog` 均返回 HTTP 200。MCP 回读应用 4 的显示名为 Mosaic Base，Target 1 的部署 13 健康，当前运行 SHA 为 `852049ff847375f5a6007e44415093581ae00ca4`，已批准路径 `/marketing/*` 生效。
- 仓库接入、应用交付和仓库管理三个变更均已同步主规范并归档。GitLab 真机验收最后单独安排，供应商回调、权限和 Target 边界的复验随相关逻辑变更执行。见[仓库供应商验收收尾](../2026-12-14-add-repository-provider-onboarding-mcp/remaining-acceptance.md)。

- 收尾清理按隔离资源 ID 执行。GitHub 测试仓 `1495617326` 和测试 App `6207157` 已回读 404。Coolify 的两个测试应用 `dkwfknf2jqwut2uoj9kjx4qb`、`at3iprnnr5hh202fnybi7gnz` 已回读不存在。验证平台库备份并完成事务回滚演练后，移除了应用 7、8 遗留的 6 条测试部署、2 条已解绑仓库记录、对应已撤销的授权和测试 App 的 5 个凭据键及其值。清理后回读应用 4 的健康部署 13 及正式仓的已验证拉取授权。操作审计与验收回执摘要保留在各自记录中。
