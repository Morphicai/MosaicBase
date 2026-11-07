# Tasks

## 1. 契约单一来源(键定义 + 校验改造)

- [x] 1.1 新建 `deploy/entrypoint/env-contract.mjs`:导出部署契约键定义(键名、必填性、类型:secret/url/origin/port/plain、占位规则、本地/远程 origin 口径),覆盖 `.env.cms.example` 与 `docker-compose.cms.yml` 的 `:?` 键全集;验收:`node -e` 导入无报错,键集与 compose `:?` 键 diff 为空
- [x] 1.2 `check-env.mjs` 改为消费 env-contract 定义:占位值识别为"待填"并输出修复指引(只报字段名,不回显值);origin 类键按部署形态判定(本地允许 http://localhost,远程要求 https origin);验收:`node --test scripts/deploy-files.test.mjs` 全绿(含既有用例)
- [x] 1.3 新增互斥消除测试:构造 `stack.sh` 生成清单对应的 env,逐键过 `configurationIssues` 必须为空;构造远程 http origin 必须被拒;验收:两条用例进 `deploy-files.test.mjs` 且通过

## 2. 旧→新命名映射(读兼容、写收敛)

- [x] 2.1 在 `docs/ENVIRONMENT.md` 建旧→新命名映射表(`OPTIMUS_API_URL / MOSAIC_API_URL / OPTIMUS_API_BASE_URL` 归一、`PORT/APP_PORT`、`DB_*/DATABASE_*`),标注 deprecated 与过渡期删除计划;验收:`pnpm check:docs` 全绿
- [x] 2.2 `check-env.mjs` 读取侧接受旧名:旧名生效时输出 deprecated 指向新名;验收:测试用例覆盖"仅配旧名→通过+提示"与"新旧都配→以新名为准"
- [x] 2.3 写入侧收敛:`.env.cms.example` 与 `stack.sh` 生成清单只出现新名;验收:`rg` 两文件无旧名,`deploy-files.test` 全绿

## 3. 双模板合一与三层归位

- [x] 3.1 `.env.example` 独有键并入 `.env.cms.example` 后删除 `.env.example`;全仓 `rg` 清扫引用并改指唯一根模板(含 `stack.sh:16,43` 注释、`docs/SELF_HOSTING.md` 等);验收:`rg -l '\.env\.example'` 只剩包级模板语境,`pnpm check:docs` 全绿
- [x] 3.2 三层模板键名一致性断言进 `deploy-files.test.mjs`:根模板覆盖服务级模板消费的键、同键同名;包级 `packages/*/.env.example` 轻量对齐键名注释(不改业务代码);验收:新用例通过
- [x] 3.3 `docs/ENVIRONMENT.md` 表格按三层(根=容器部署契约/服务级=字段说明/包级=本地开发契约)重写,指向唯一契约;验收:`pnpm check:docs` 全绿、`node --test scripts/check-docs.test.mjs` 全绿

## 4. 冗余文件处置(非业务)

- [x] 4.1 出非业务冗余文件处置清单(`docker-compose.prod.yml`、双模板合一后的残留物),逐项标注 保留/归档/删除 与理由;业务相关(Notes/partner/marketing/order 系)显式排除在清单外;验收:清单作为本 change 的验证记录附件
- [x] 4.2 按清单执行处置(删除前确认、git 可回滚),`docker-compose.prod.yml` 的引用清扫随行;验收:`rg -l 'docker-compose\.prod'` 无活跃引用,`pnpm check:docs` 全绿

## 5. 整体验收

- [x] 5.1 干净目录实测:从根模板生成配置 → `check-env` 全绿 → `deploy/stack.sh` 起到三服务 healthy;验收:命令输出留档(http/https 互斥消除的实测证据)
- [x] 5.2 全量校验:`node --test scripts/deploy-files.test.mjs scripts/check-docs.test.mjs`、`pnpm check:docs`、`pnpm check:ports`、`openspec validate --specs --strict` 全绿;且 `git diff --stat` 确认零 packages 业务代码改动;验收:结果写入 verification 记录
