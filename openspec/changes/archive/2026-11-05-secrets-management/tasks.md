# Tasks

## 1. 领域模型与迁移

- [x] 1.1 新增 `op_secret_group` / `op_secret` / `op_secret_value` 实体与 TypeORM 迁移(键名正则约束、 (secret, env, version) 唯一、版本追加不覆盖),验证迁移可重复执行且 `openspec validate` 不受影响
- [x] 1.2 复用 `AuthSecretCipher` 实现值加解密存取层,单测覆盖:写入为密文、读回解密一致、历史版本保留

## 2. 服务层与管理 API

- [x] 2.1 分组与键 CRUD 服务 + 管理 API(清单/详情只露元数据),持 `platform:secrets:write` 可建改删,验证冲突错误码稳定
- [x] 2.2 值写入(按环境追加版本并激活)与 write-only 守卫,API 测试验证无任何明文回读路由(路由快照比对)
- [x] 2.3 能力码 `platform:secrets:read` / `platform:secrets:write` / `platform:secrets:rotate` 挂统一守卫与预置模板,验证无权限请求被拒
- [x] 2.4 写操作与解析全审计(不记值),审计记录测试覆盖创建/写值/删除

## 3. 引用解析 SPI

- [x] 3.1 实现服务端内部解析接口 `resolve("group/KEY", env)`(不注册任何 HTTP 路由),单测覆盖:成功解析、环境值缺失稳定错误码、解析审计
- [x] 3.2 评审确认 SPI 无 controller 依赖(代码搜索验证仅站内服务引用)

## 4. 管理端 UI

- [x] 4.1 mosaic-admin 密钥管理页:分组列表、键与各环境值状态、引用方占位、write-only 录入表单,验证全流程可走通(建组→建键→写值→清单可见)
- [x] 4.2 中英文案与界面约定核对(参照 ADMIN_UI_COMPONENT_AUDIT)

## 5. 收尾

- [x] 5.1 安全文档补加密模型差异说明(服务端 AES-256-GCM,非 E2EE;MVP 轮换语义=改值后需消费方重新部署生效)
- [x] 5.2 运行 `pnpm check:docs`、`openspec validate --strict`、包级定向测试,结果写入 verification.md

## 6. 阶段门(对照 review-baseline.md,逐门向用户汇报后再继续)

- [x] 6.1 Gate G1(任务组 1–2 后):按基线 G1 清单演示+自查,证据写入 verification.md,用户确认后进入任务组 3
- [x] 6.2 Gate G2(全部任务后):按基线 G2 清单全量对照拍板项 1–6,确认无二期项提前混入,用户确认后归档
