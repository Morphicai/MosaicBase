# 端口号分配规则

> 记录时间：2026-09-21。目的：把现有 80xx 段"新增服务时顺手往后加"的分配方式，
> 整理成有规律、可查的区间划分，避免以后继续随意分配导致混乱和冲突。
> **不推翻现有已占用端口**，现有服务端口全部保持不变，只是把它们归类进对应区间，
> 并给未来新增服务定下"该落在哪个区间"的规则。
> 不考虑 Zeabur 或其他云平台的部署约束——当前没有实质性的生产部署，
> 这份规则只管本地开发和未来自建部署。

## 区间划分

判据借用架构文档（`ARCHITECTURE_TARGET_STATE_BACKEND.html`）里"平台基础设施层
vs 业务微服务层"的分层判据：平台自己的进程（网关/中台/外壳）归一组，业务微服务
归另一组，demo/技术验证类归第三组。都不占用常见前端框架默认端口（3000/5173/4200等）
或行业惯用默认端口（3306/6379/9000等，那些留给基础设施本身）。

| 区间 | 用途 | 现有占用 | 下一个可用 |
|---|---|---|---|
| **8080-8088** | 平台核心（Gateway / 中台基础设施 / 前端外壳），不区分具体属于哪个基础设施模块，新增平台级进程从这段找空位 | 8080 Caddy、8082 optimus-ui、8084 optimus-api、8086 optimus-next、8087 agent-service | 8081、8083（dev环境被adminer占用，生产环境空闲）、8085 |
| **8089-8099** | 业务微服务（L2，order-service这类），新增一个业务微服务就从这段网上依次取号 | 8089 partner-service、8090 marketing-service、8091 order-service | 8092 |
| **8100-8109** | demo / 技术验证类（不算正式业务微服务，比如探索性质的原型） | 8088 zone-activity（历史遗留，落在8080-8088段内，不移动，仅在此说明它实际属于这一类不是平台核心） | 8100（下一个新的demo类从这里起，不要再往8080-88段挤） |
| **5190-5199** | 本地开发用 Vite dev server（各业务微服务的 admin-app 子项目，仅本地独立调试用，不进生产构建） | 见下方"Vite admin-app 端口"表 | 5194 |
| 3306 / 6379 / 9000-9001 | 基础设施（MySQL / Redis / MinIO），沿用官方镜像默认端口，不改 | 见现状 | — |

**规则**：
1. 新增一个平台核心/中台进程 → 从 8080-8088 段找空位。
2. 新增一个业务微服务 → 从 8089 起，取当前最大值 +1。
3. 新增一个 demo/技术验证类项目 → 从 8100 起，不要占用 8080-8099 段（避免和正式服务混在一起，将来分不清哪个是要长期维护的）。
4. 基础设施（数据库/缓存/对象存储）继续用官方默认端口，不改。
5. 任何新端口分配后，回来更新本文档的"现有占用"列。

## 现状清单（2026-09-21 盘点结果，未改动分配，仅归类）

| 服务 | 端口 | 区间 | 来源 |
|---|---|---|---|
| Caddy（管理后台网关入口） | 8080 | 平台核心 | `Caddyfile`、`docker-compose.prod.yml` |
| optimus-ui（管理后台前端） | 8082 | 平台核心 | `packages/optimus-ui/.env.example` |
| optimus-api（Gateway/平台核心） | 8084 | 平台核心 | `packages/optimus-api/.env`、根 `.env.example` |
| optimus-next（C端网关外壳） | 8086 | 平台核心 | `packages/optimus-next/package.json` |
| agent-service（通用Agent能力） | 8087 | 平台核心 | `packages/agent-service/src/server.ts` |
| zone-activity（技术验证demo） | 8088 | **demo类**（历史遗留在平台核心段内，不移动） | `packages/zone-activity/package.json` |
| partner-service（业务微服务） | 8089 | 业务微服务 | `packages/partner-service/.env` |
| marketing-service（业务微服务） | 8090 | 业务微服务 | `packages/marketing-service/.env` |
| order-service（业务微服务） | 8091 | 业务微服务 | `packages/order-service/.env` |

## Vite admin-app 端口（本地开发专用，现状记录，非新分配）

三个业务微服务各自的 `admin-app` 子项目（Vite）**已经手工配置了不同端口**，互不
冲突（此前调研一度误判为"未配置会撞5173"，核实后更正）：

| 子项目 | 端口 | 来源 |
|---|---|---|
| `packages/partner-service/admin-app` | 5191 | `admin-app/vite.config.js` `server.port` |
| `packages/marketing-service/admin-app` | 5192 | `admin-app/vite.config.js` `server.port` |
| `packages/order-service/admin-app` | 5193 | `admin-app/vite.config.js` `server.port` |

下一个新业务微服务的 admin-app 用 5194，以此类推，纳入 5190-5199 段规则。

## 本次顺手修复的两处配置问题（不属于"重新分配"，是修复写错的值）

1. `packages/optimus-api/src/main.ts` 里 `config.get("app.port") || 8080` 的兜底
   默认值改为 `8084`——原写法与真实生效的 yaml 默认值（`APP_PORT:8084`）不一致，
   且恰好撞上 Caddy 的 8080，属于死代码但容易误导阅读者，已改成跟实际生效值一致。
2. 根 `.env.example` 里 `REACT_APP_CLIENT_URL`/`NEXT_PUBLIC_CLIENT_URL` 默认值从
   `http://localhost:3000` 改为 `http://localhost:8086`——optimus-next 实际监听
   8086，写 3000 会让照示例配置的人连不上。

## 明确不做的事

- 不迁移现有服务已占用的端口，避免无意义的改动成本。
- 不适配任何云平台（Zeabur等）的端口分配约束——当前没有实质性生产部署，
  等真正需要部署时再按目标平台的要求另行调整，不在这份规则里预判。
