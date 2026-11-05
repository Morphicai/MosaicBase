# Verification: secrets-management

## Gate G1(2026-11-05,任务组 1–3 完成后)

### 迁移(任务 1.1)
- 新增 `1793200000000-SecretsManagement.ts` + portable schema(三张表,索引名按 DefaultNamingStrategy,无外键)。
- 测试 `migrations/__tests__/secrets-management.migration.spec.ts`:better-sqlite3 内存库建表 → 重复 up 幂等 → 三条唯一约束(group.name / (group_id,key_name) / (secret_id,env,version))实测触发 → down 全删 → 再 up 成功。**1/1 通过**。

### 服务层(任务 1.2 / 2.1–2.4 / 3.1)
- 测试 `system/secrets/__tests__/secrets.service.spec.ts`,**8/8 通过**:
  1. 建组→建键→写值→清单只露元数据;数据库中只有密文(`encrypted_payload` 不含明文);内部解析解密回原文;
  2. 写值追加版本:v1 失活保留、v2 激活,解析得 v2;
  3. 环境隔离:staging 无值解析抛 `SECRET_ENV_VALUE_MISSING`,prod 正常;
  4. 权限:无 `platform:secrets:write` 写被拒、无 read 列被拒、超管 `*` 全通(经 `@mosaic-base/permission` 的 `matches` 通配匹配,未手写 includes);
  5. 轮换独立能力码:持 write 不能 rotate;
  6. 组内键名冲突 `SECRET_EXISTS`、非法键名/组名拒绝;
  7. 删分组级联删键与值;
  8. 审计:create-group/create-secret/write-value/resolve 均留痕且序列化后不含明文。

### write-only 路由核对(任务 2.2 / 3.2)
- `secrets.controller.ts` 全部路由:GET 仅返回元数据(分组列表/键清单/键的环境值状态),无任何返回明文的路由;`resolve` 只在服务层,controller 无任何引用(rg 核实零匹配)。
- controller 类级 `@PermResource("platform:secrets")` 推导 GET→read / 写→write;rotate 路由方法级 `@Perm("platform:secrets:rotate")`。

### 权限目录
- `packages/platform-permissions` 新增 `secrets` 资源(read derived / write derived / rotate explicit)。
- `pnpm check:perm-sync` 对账通过;`pnpm check:perm-codes` 通过。

### 修正记录
- 初版能力码误写两段式 `secrets:read` 等,与权限码三段式规范冲突(matches 校验失败)——已修正为 `platform:secrets:read/write/rotate`,proposal/design/spec/tasks 同步更正。

### 与基线对照(G1 清单)
- 迁移幂等可重复执行、单测绿 ✅
- write-only、无回读路由 ✅
- 无权限请求被拒 ✅
- 未做轮换传播(config-stale)、外部 SPI、运行时拉取 ✅(无提前混入)
- 待 G2:管理端 UI、安全文档、全量检查。


## Gate G2(2026-11-05,任务组 4–5 完成后)

### 管理端 UI(任务 4.1 / 4.2)
- 新页面 `/secrets`(mosaic-admin):分组列表/切换、键清单(键名/备注/环境值版本徽标)、新建分组/键、写值与轮换对话框(值输入框 `type=password`、write-only 提示文案)、删除分组(级联提示)/键。
- 权限门:页面 `platform:secrets:read` 才渲染,写/轮换按钮按 `platform:secrets:write` / `platform:secrets:rotate` 分别显示;BFF(`lib/secrets-management.ts`)路由白名单 + 同源校验 + 字段收窄,rotate 走独立能力码。
- 中英文案齐(zh-CN/en-US `secretsUi`);导航入口(`workspace-shell`)按 read 权限显隐。
- `npx tsc --noEmit`(mosaic-admin)通过;对照 ADMIN_UI_COMPONENT_AUDIT:shadcn 应用内组件、无新 UI 包、只写不读、密码型输入不回显。

### 安全文档(任务 5.1)
- `docs/SECURITY_MODEL.md` 新增「密钥管理」节:服务端 AES-256-GCM 非 E2EE 差异、write-only、MVP 轮换语义(改值后需消费方重新部署)、内部 SPI 不出 HTTP。

### 全量检查(任务 5.2)
- `pnpm check:docs` ✅(296 文档/1108 引用);`node --test scripts/check-docs.test.mjs` ✅(0 fail)
- `pnpm check:ports` ✅;`pnpm check:licenses` ✅(35 包/13 可分发)
- `openspec validate --specs --strict` ✅(88 spec 全过);`git diff --check` ✅
- 定向测试复跑:secrets 服务 + 迁移共 **9/9 通过**;`pnpm check:perm-sync` / `check:perm-codes` ✅(G1 已记录)

### 与基线对照(G2 清单,拍板项 1–6 全量)
1. 统一维护的地方(管理端界面)✅——/secrets 页可建组/键/写值
2. 分组、按环境、ref 引用注入✅——分组+env 版本+解析 SPI(deployment-control-plane 将消费;ref 字段已入 manifest 规范)
3. 自研薄层,复用 AES-256-GCM 地基✅——未引入任何外部密钥依赖
4. write-only✅——无回读路由 + UI 密码输入 + 审计无值
5. 分期边界✅——无轮换传播/config-stale/外部 SPI 代码混入
6. 永不做项✅——无运行时拉取注入

**结论:无偏差。** 剩 6.2(G2 用户确认)与归档。
