# Tasks

## 1. 许可与交付资料

- [x] 1.1 根MIT LICENSE填写Morphix，自有包license统一且第三方许可保留；检查元数据/引用一致。
- [x] 1.2 补安全/贡献/第三方/未发布版本资料与可运行入口，对齐完整备份延期而保留未验事实，check:docs通过。

## 2. 安全与状态

- [x] 2.1 源码/Git历史秘密检查有脱敏报告与实际处置，无secret值进入对话/公开产物。
- [x] 2.2 生产依赖按实际镜像/可达性审计，必要修复和回归通过；未解决的真实发布阻断保留。
- [ ] 2.3 适用项完成后同步规范/归档与提交推送，推进同版公开演示和发布；未满足条件不标完成。（规范已同步、变更于2026-10-21归档；私密报告渠道已选定GitHub Private Vulnerability Reporting，经核实该功能仅对公开仓库可用，将在仓库转公开(T12)当天启用并更新SECURITY.md；同版公网演示与发布按2026-10-21决策后置到最终部署环节，由T11/T12与[迭代方向2026-10-21](../../../../docs/public-build/ITERATION_DIRECTION_20261021.md)承接）

## 3. CI基线收口

- [x] 3.1 处理真实MySQL全量迁移后与实体的291条schema差异，区分列定义、索引和外键并完成全新/增量验证；不能以默认SQLite验收代替。发现记录见[存储收尾CI证据](../archive/2026-10-16-storage-s3-provider-expansion/verification.md#ci基线问题)。（漂移至复测时已积累为305条；根因是portableColumn一刀切剥离CURRENT_TIMESTAMP精度导致datetime(6)列缺陷，已按方言修复并新增database-config方言测试。不回改历史迁移：新增1792900000000-MySqlSchemaReconciliation单一收敛迁移306条语句，按dropForeignKey 24/dropIndex 25/CHANGE 215/createIndex 29/addForeignKey 13分桶排序，DROP/CREATE以information_schema存在性守护支持部分失败重跑，仅mysql/mariadb方言执行。真实MySQL验证：全新库39迁移与含历史数据的增量库双向schema:log均"up to date"，增量库遗留用户完好；sqlite回归application-operations 13测试通过）
- [x] 3.2 修正权限快照扫描器按类识别Controller，解决同文件两个Controller导致的GET /public/site重复标识，审查权限基线并通过真实CI。权限码、目录及种子对账通过不代替该项。（perm-snapshot/perm-sync改为按export class分段，新增AdminSessionAccess=session通道；基线重生成后本地perm-snapshot --check/perm-sync --check/check-perm-codes/check-seed-fixture-sync全绿；旧基线为2026-09管理员命名期，角色改名造成整集差异，已审查新基线无unmarked、anon通道无管理端点）
- [x] 3.3 更新并复验Built-in Auth Provider E2E夹具：MySQL历史用户插入缺少必需user_id；SQLite向导测试仍假设默认username-password不存在。先核对当前模型/默认种子与用例目标，再分别通过两种组合的真实CI；不通过修改产品默认行为来迎合旧夹具。（夹具改为配置既有canonical连接，走当前控制台的source configuration API与Realm绑定开关，不恢复旧向导；SQLite组合test:auth-integration通过。MySQL腿seed重写为按当前归属模型直接落行——运行时只查op_auth_account_identifier的v1 keyed digest，旧"重跑1733380000000迁移体"做法已被AuthAccountOwnership删表破坏且造不出可登录状态；新seed保留hash_version 0+rounds 10以证明登录后运行时升级工作因子，实测MySQL+Redis隔离Core全E2E通过且legacy凭据升级为$2b$12$/hash_version 1，seed幂等可重跑）
