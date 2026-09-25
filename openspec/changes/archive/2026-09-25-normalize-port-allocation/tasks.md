# Tasks

## 1. 端口登记与防漂移机制

- [x] 1.1 新建 `config/port-allocation.json`，登记平台、L2、demo、开发工具和基础设施的完整端口槽位；校验每个应用的偶数主端口/奇数预留端口不重叠，且分段符合 design.md 的已确认表。
- [x] 1.2 新建 `scripts/check-port-allocation.mjs`，读取登记表并校验所有受管服务的运行端口、Vite 端口、Docker `EXPOSE`、Compose 宿主机映射和服务目录地址；为合法映射、重复端口、未登记监听值和错误 L2 生产映射分别编写自动化测试或 fixture 验证。
- [x] 1.3 将端口检查接入 GitHub Actions，并在当前分支运行脚本通过；确认检查排除归档文件、生成产物和 `listen(0)` 的临时测试服务器。

## 2. 平台与开发工具槽位迁移

- [x] 2.1 将 agent-service 默认监听、Docker `EXPOSE`、服务目录内置声明、调用方和测试 fixture 从 `8087` 迁移到 `8088`；静态端口检查确认 health/registry 指向新地址。
- [x] 2.2 保持 Caddy `8080`、optimus-ui `8082`、optimus-api `8084`、optimus-next `8086` 的主端口不变，并将 `8081/8083/8085/8087/8089` 明确登记为其所属应用保留端口；端口检查确认无其它受管配置占用这些槽位。
- [x] 2.3 将开发 Compose 的 Adminer 宿主机端口从 `8083` 改为 `8200`，更新启动说明；运行 `docker compose -f docker-compose.dev.yml config` 并验证 `8200:8080` 是唯一 Adminer 映射。

## 3. L2 服务与本地 admin-app 槽位迁移

- [x] 3.1 将 partner-service 的 Nest 默认值、`.env.example`、Docker `EXPOSE`、本地调用默认地址和闭环/E2E fixture 从 `8089` 改为 `8100`；将其 Vite admin-app 从 `5191` 改为 `8101`，静态配置与端口检查通过。
- [x] 3.2 将 marketing-service 的 Nest 默认值、`.env.example`、Docker `EXPOSE`、本地调用默认地址和闭环/E2E fixture 从 `8090` 改为 `8102`；将其 Vite admin-app 从 `5192` 改为 `8103`，静态配置与端口检查通过。
- [x] 3.3 将 order-service 的 Nest 默认值、`.env.example`、Docker `EXPOSE`、本地调用默认地址和闭环/E2E fixture 从 `8091` 改为 `8104`；将其 Vite admin-app 从 `5193` 改为 `8105`，分别启动并验证 `/health` 与 Vite 首页可达。镜像验证中发现并同时修复三个业务服务错误指向 `dist/main.js` 的生产启动脚本，使其执行实际构建产物 `dist/src/main.js`；订单镜像在 8104 启动并经内部 secret health smoke 通过。
- [x] 3.4 更新生产 Compose 的 L2 环境配置以显式传入新 `APP_PORT`，同时确认 L2 服务没有 `ports:` 宿主机映射；用 `docker compose -f docker-compose.prod.yml config`（提供必需占位环境变量）验证容器内目标与公开入口边界。

## 4. Demo 与服务目录数据迁移

- [x] 4.1 将 zone-activity 从 `8088` 迁移到 `8180`，更新 package/Docker/Next 配置、服务目录 seed、Gateway target 和验证脚本；已启动并直接访问 `8180/activity` 验证新监听值。
- [x] 4.2 将 demo-activity 静态服务器和服务目录 seed 从 `5190` 迁移到 `8182`，并验证 `node examples/demo-activity/serve.mjs` 默认监听新端口及 `/health` 可达。
- [x] 4.3 为 optimus-api 新增幂等 TypeORM 数据 migration，更新已有 `op_sys_service_registry` 中 partner/marketing/order/zone/demo/agent 的内部 `base_url` 及 demo 的 `embed_url` 到新端口；在含旧值的临时数据库运行 TypeORM migration，断言只修改指定服务且重复执行安全（临时 MySQL 库已验证并删除）。
- [x] 4.4 同步 `builtin-services.config.ts`、`builtin-subapps.config.ts`、`seed-definitions.ts` 与仍受运行时读取的 seed/registry 来源；静态检查确认每个内置服务返回登记表指定的新内部地址。

## 5. 文档与本地环境迁移说明

- [x] 5.1 重写 `docs/PORT_ALLOCATION.md`：以端口登记表为权威来源，说明连续双端口槽位、各区间、宿主机暴露与容器内监听的区别，并删除 5190 段旧规则。
- [x] 5.2 更新 `CLAUDE.md`、架构/部署文档、Quick Start、`.env.example` 和用户可见安装/API 示例中的旧端口；受管源码与文档已清除旧 L2/Vite/3000 启动地址，migration 与历史记录中的旧值仅作为回填依据保留。
- [x] 5.3 在迁移说明中列出开发者必须更新的未跟踪 `.env` 键和值，并说明生产浏览器仍只通过 `:8080`/`:8086` Gateway 入口访问，不能直连 810x/818x 服务端口。

## 6. 集成验证与收尾

- [x] 6.1 同时启动 optimus-api、optimus-ui、optimus-next、agent-service、三个 L2 服务、zone-activity 和 demo-activity；通过端口检查及进程监听检查确认所有实际监听都落在登记槽位。实现中同时修复了 optimus-api 生产脚本错误指向不存在的 `dist/main`，统一执行实际产物 `dist/src/main.js`。
- [x] 6.2 运行 Gateway 多进程 smoke：C 端 Public API、`/admin/{scope}` embed 页面、zone 页面和 Internal Plane 均正确分流；生产边界的 L2 直连负例仍被拒绝。验收中发现并修复三个服务的静态资源根目录仍按旧 `dist/public` 查找，实际构建入口为 `dist/src` 而静态产物位于包根 `public`；同时修复 development Gateway 的 iframe frameguard 与 admin-embed.js scope 路径。真实浏览器验收已确认动态菜单、订单 iframe 和订单 API/统计页加载成功，且无 500/页面异常。
- [x] 6.3 运行三个 Vite admin-app 于 `8101/8103/8105`，确认互不冲突且生产构建产物不要求这些宿主机端口暴露（三个 dev server 同时启动并分别返回合伙人/营销/订单管理台 HTML，订单生产构建亦已在独立镜像中通过）。
- [x] 6.4 运行四服务全量测试、端口检查、`check:perm-sync`、`check:perm-codes`、`check:sdk-usage` 与 migration CI 等价检查；API 50 suite/502 tests、partner 13/105、marketing 1/7、order 9/38 均通过，四服务 schema:log 无 drift。
