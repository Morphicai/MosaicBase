# Proposal

## Why

部署配置面存在双契约、三名字、口径互斥三类真实冲突:`.env.example` 与 `.env.cms.example` 两份根模板并存(前者缺 5 个 compose `:?` 必填键、`change-me` 占位被 `check-env` 显式拒绝),同一 Core 地址有 `OPTIMUS_API_URL / MOSAIC_API_URL / OPTIMUS_API_BASE_URL` 三个名字,`stack.sh` 生成 `http://localhost` 值而容器校验器要求 HTTPS origin——冲突已实测复现。部署者照任一模板填都会踩坑,这是 2026-11-07 裁决后波 A(现阶段唯一开工面)要收口的地基问题。

## What Changes

- 根目录只保留一份可提交的部署契约模板(`.env.cms.example` 收编为唯一根模板,`.env.example` 并入后移除),覆盖 compose 全部 `:?` 必填键,占位值可被 `check-env` 正确识别为"待填"而非"非法"。
- 三层模板职责归位:根模板=容器部署契约;`deploy/entrypoint/*.env.example`=服务级字段说明;`packages/*/.env.example`=本地开发契约。三层键名一致,不再各自漂移。
- 建立旧→新命名映射表(非 **BREAKING** 过渡):`OPTIMUS_API_URL / MOSAIC_API_URL / OPTIMUS_API_BASE_URL` 归一为一个规范名,`PORT/APP_PORT`、`DB_*/DATABASE_*` 同理;旧名在映射表内保留一过渡周期并标记 deprecated,读取侧兼容、写入侧(模板与生成脚本)只出新名。
- `check-env` 与 `stack.sh` 口径对齐:本地生成值与校验器对 origin/protocol 的要求一致,消除 http/https 互斥;`check-env` 对必填键缺失与占位值给出可执行的修复指引,只报字段名不输出秘密值(既有红线不变)。
- `docs/ENVIRONMENT.md` 指向唯一契约,表格按三层归位重写,不再并列两份根模板。
- 非业务冗余文件处置:遗留 `docker-compose.prod.yml`(与现 Dockerfile 脱节)按归档或移除处置;处置清单先出后删。**明确不动业务文件**——Notes、partner/marketing/order 相关文件归后置业务大任务。

## Capabilities

### New Capabilities

(无)

### Modified Capabilities

- `cms-self-hosted-runtime`: 部署配置契约的行为要求变化——唯一根模板作为部署契约来源、旧名过渡映射的读取兼容语义、启动前配置检查与本地生成值的口径一致性(消除同一键生成值与校验规则互斥)。其余既有要求(非 root、持久卷、三镜像默认组合、不输出秘密值)不变。

## Impact

- 配置文件:根 `.env.example`/`.env.cms.example` 合一,`deploy/entrypoint/*.env.example` 与 `packages/*/.env.example` 键名校准(仅改键名/注释,不改业务逻辑)。
- 脚本:`deploy/entrypoint/check-env.mjs`、`deploy/stack.sh`、`scripts/check-env` 相关测试(`deploy-files.test` 等)。
- 文档:`docs/ENVIRONMENT.md` 为主,`docs/SELF_HOSTING.md` 中环境变量引用处随动。
- 冗余文件:`docker-compose.prod.yml` 处置(归档或删除,执行前出清单确认)。
- 不影响:任何 packages 业务代码、数据库迁移、API 行为;Notes/partner 等业务残留文件保持原样。
