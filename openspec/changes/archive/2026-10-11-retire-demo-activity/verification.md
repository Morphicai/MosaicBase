# Verification

2026-10-11，仅退役 demo-activity。删除 examples/demo-activity 的三项旧资产，移除默认服务种子、SQL 引导登记、权限 namespace/exception、端口分配与工具引用；admin-embed 改为运行自身 VM 协议测试。种子 revision 更新为 2026-10-11.1，当前模板 10 表、87 行。

## 验证结果

- 完整 TypeORM 历史 + 真实 SQLite 退役迁移/种子测试 4 项通过；测试加载 ServiceRegistryEntity，以覆盖应用/CLI 的元数据映射。验证其它业务服务与相似名称保留、归组子节点提升、专用配置与权限删除、重复执行和新安装种子不重建入口。
- permission 54 项、旧后台授权 20 项、admin-embed 2 项、端口分配 5 项测试通过。
- Core 生产构建、check:ports、check:perm-codes、check:perm-sync、种子 fixture 同步与 check:docs 通过。
- 本地通过现有 migration:run 升级：删除 demo-activity 服务登记 1 行；该示例 manifest 历史、字典配置/集合、角色权限原来均 0 行。其它服务配置、管理员/角色、文章/版本与字典记录的前后指纹一致。
- Core 重启后健康/安装状态 200；后台登录 200；Portal 首页 200；Gateway `/admin/demo-activity/` 404。

## 限制与迁移记录

首轮迁移曾因 TypeORM 加载 Entity 后将 parent_key 解释为属性名而失败，事务完整回滚。修正为物理列和参数化 SQL，并增加加载 Entity 的回归场景后，标准迁移执行成功。

本次不启动或验收合伙人、营销、订单业务服务；只保留它们的现有实现和登记。营销业务页仍有占位，真实支付/沙箱验收未补齐。接口承载能力不代表这些业务已逐项完成。

清理的示例测试数据不支持 down 恢复，回滚明确报错。MySQL/PostgreSQL 沿用同一迁移与引擎参数机制，本次实际数据库执行只覆盖 SQLite。历史迁移和旧验收仍保留 demo-activity 当时的事实。
