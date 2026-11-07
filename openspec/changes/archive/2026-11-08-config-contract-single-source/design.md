# Design

## Context

配置面现状(证据见 proposal 与四方向计划):根目录 `.env.example`(2374B)与 `.env.cms.example`(2097B)双模板并存,前者缺 5 个 compose `:?` 必填键且 `change-me` 占位被 `check-env.mjs` 拒绝;`stack.sh` 首次运行生成 `.env` 时写入 `SITE_DOMAIN=http://localhost:8090` 等值,而 `check-env.mjs` 的 `url(key, https, originOnly)` 对同键要求 HTTPS origin——生成器与校验器口径互斥,已实测复现。三层模板(根/`deploy/entrypoint/*.env.example`/`packages/*/.env.example`)键名各写各的。测试基线:`scripts/deploy-files.test.mjs` 已引用 `check-env.mjs` 的 `configurationIssues` 与服务级模板,是现成的机器校验落点。

约束:波 A 不改任何业务代码;Notes/partner 等业务残留文件不动;`docs/ENVIRONMENT.md` 是人读契约的描述,随本 change 一并更新(三层归位 + 旧→新命名映射表)。

## Goals / Non-Goals

**Goals:**
- 部署契约只有一个机器可校验的真相源:根模板 + `check-env` 规则表,二者由同一份键定义驱动。
- 旧→新命名映射落地为可执行的兼容层(读旧名、写新名、deprecated 提示),不是一张纸上表格。
- 生成值与校验规则永不互斥——`stack.sh` 生成的每一行都能通过 `check-env`。
- 非业务冗余文件(`docker-compose.prod.yml` 等)出处置清单并执行,执行前可回滚。

**Non-Goals:**
- 不改任何 packages 业务代码、不改 API 行为、不动数据库迁移。
- 不动 Notes/partner/marketing/order 相关文件(业务大任务)。
- 不做镜像版本化、不做部署配方(波 B);不做变量名的永久双轨(过渡期后旧名删除)。
- 不为旧测试账号/旧配置写兼容分支(AGENTS.md 红线)。

## Decisions

1. **`.env.cms.example` 为唯一根模板,`.env.example` 并入后删除。** 前者已被 `docker-compose.cms.yml` 的 `:?` 键集与 `stack.sh` 注释引用,键集更接近完整;把 `.env.example` 独有的键(如有)并入后删除。备选"新建第三份模板"被否:双契约之病根就是多来源,再加一份更糟。
2. **键定义单一来源:把"必填键 + 占位规则 + URL/origin 口径"抽成 `deploy/entrypoint/env-contract.mjs` 导出的结构化定义,`check-env.mjs` 消费它;`stack.sh` 的生成清单以注释/清单形式对齐并在 `deploy-files.test.mjs` 里做互斥断言。** 备选"check-env 改宽松(允许 http)"被否:HTTPS origin 是安全口径,降校验是削足适履;备选"stack.sh 全部改成 https 假值"被否:本地 compose 就是 http,假 https 会骗过校验但骗不过运行时。口径规则按**环境分层**:origin 类键本地允许 `http://localhost`,远程/生产要求 https——校验器按 `MOSAIC_BIND_HOST`/部署形态判定,而不是一刀切。
3. **命名映射做成"读兼容 + 写收敛"的过渡层**:canonical 名以 NAMING.md 目标名为准(`MOSAIC_*` 系);`check-env` 读取时接受旧名(`OPTIMUS_API_URL` 等)并输出 deprecated 提示;模板与 `stack.sh` 只写新名;映射表随 `docs/ENVIRONMENT.md` 发布,过渡期后删旧名。备选"直接 breaking 切换"被否:部署者存量 `.env` 会静默失效;备选"永久双轨"被否(用户已定 D2:过渡映射表)。
4. **三层模板归位靠机器断言而不是文档叮嘱**:`deploy-files.test.mjs` 增加键名一致性用例(根模板 ⊇ 服务级模板消费的键;同键同名),防再次漂移。
5. **冗余文件处置先清单后删除**:本轮识别的非业务冗余(`docker-compose.prod.yml`、双模板合一后的残留)列入 tasks 的处置清单任务,删除前 `git` 可回滚且在 change 验证记录中留清单;业务相关文件(NOTES/partner 系)显式排除。

## Risks / Trade-offs

- [check-env 增加"按部署形态判定 https"逻辑,判定条件写错会误放行生产 http] → 判定只认显式形态信号(远程 origin 非 localhost 即要求 https),测试用例覆盖本地/远程两侧;误放行方向上再加 `probe.mjs` 策略面检查兜底(波 B)。
- [旧名兼容层若实现成静默回退,会掩盖配置错误] → deprecated 提示必须出现在启动输出,且 `deploy-files.test` 断言提示存在;过渡期结束删除旧名是 tasks 里的显式任务。
- [`stack.sh` 生成清单与 env-contract 定义靠测试对齐,若有人只改一侧] → 互斥断言测试(生成值 ⊆ 契约键集 且逐键过校验)会红,`check:docs` 之外纳入常规测试命令。
- [.env.example 删除影响引用它的文档/脚本] → tasks 里有 `rg` 全仓引用清扫,替换为唯一根模板引用。

## Migration Plan

1. 落 env-contract 定义 + check-env 改造(读兼容/写收敛),本地 `node --test scripts/deploy-files.test.mjs` 全绿。
2. 合一双模板、`stack.sh` 生成清单对齐;干净目录跑 `stack.sh` 生成 → `check-env` 全绿(互斥消除的实测验收)。
3. 文档与引用清扫(ENVIRONMENT.md、SELF_HOSTING.md 等),`pnpm check:docs` 全绿。
4. 冗余文件按清单处置。
5. 回滚:每步独立 commit,回滚即 revert;`.env.example` 删除前内容已并入根模板,revert 可完整恢复。

## Open Questions

- 过渡周期长度(一个 minor 版本还是两个)——不阻塞实施,删除旧名的任务里再定。
- `packages/*/.env.example` 包级模板是否本波就全部键名校准,还是先改根/服务级两层——包级涉及本地开发习惯,倾向随文档清扫一并做轻量对齐,重命名留业务大任务后。
