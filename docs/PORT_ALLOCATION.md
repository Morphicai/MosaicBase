# 端口分配规范

> 2026-09-23 生效。机器可读的唯一事实源是
> [`config/port-allocation.json`](../config/port-allocation.json)；本文件解释规则和运行
> 边界。提交前运行 `pnpm check:ports`，CI 也会校验受管启动配置是否与登记表一致。

## 核心规则

1. 每个应用占用一对连续端口：**偶数**是主进程监听端口，紧随的**奇数**属于同一应用，
   用于本地 admin-app、sidecar 或未来扩展。未运行前端也不能把保留端口让给别的服务。
2. **分配不等于暴露**。当前默认CMS部署的浏览器入口是mosaic-admin `:8090`与
   optimus-next `:8086`；旧Caddy `:8080`只属于保留的另一部署形态。L2/demo 的监听端口只在容器内网使用，浏览器经 Gateway
   的 `/api/{scope}`、`/admin/{scope}`、`/{scope}` 访问它们。
3. 业务服务的本地 Vite 前端使用其槽位的奇数端口；生产中 admin-app 构建进服务静态产物，
   不映射该端口。
4. 新服务必须先在 `config/port-allocation.json` 分配槽位，再添加监听配置、服务目录地址或
   Compose 映射；不可直接挑一个“看起来空闲”的端口。

## 分配表

### 平台应用：8080–8099

| 应用 | 主端口 | 保留端口 | 默认CMS宿主机暴露 |
|---|---:|---:|---|
| Caddy 管理入口 | 8080 | 8081 | 不在默认CMS组合 |
| optimus-ui | 8082 | 8083 | 不直接暴露 |
| optimus-api / Gateway | 8084 | 8085 | 不直接暴露 |
| optimus-next | 8086 | 8087 | 8086 |
| agent-service | 8088 | 8089 | 不直接暴露 |
| mosaic-admin | 8090 | 8091 | 8090，默认绑定loopback |

### L2 业务服务：8100–8179

| 服务 | API/运行端口 | 本地 Vite admin-app | 生产宿主机暴露 |
|---|---:|---:|---|
| partner-service | 8100 | 8101 | 不直接暴露 |
| marketing-service | 8102 | 8103 | 不直接暴露 |
| order-service | 8104 | 8105 | 不直接暴露 |
| auth-provider-better-auth-service | 8106 | 8107 | 不直接暴露 |

后续 L2 服务按下一个未占用的偶数槽位递增。

### Demo：8180–8199

| 应用 | 主端口 | 保留端口 |
|---|---:|---:|
| zone-activity | 8180 | 8181 |
| mosaic-shell-example | 8182 | 8183 |
| mosaic-reference-site（独立运行） | 8184 | 8185 |
| mosaic-notes | 8186 | 8187 |

### 开发工具与基础设施

| 组件 | 宿主机端口 | 说明 |
|---|---:|---|
| Adminer | 8200 | 容器内部仍监听 8080；仅 `docker-compose.dev.yml` 使用 |
| MySQL | 3306 | 官方默认端口 |
| Redis | 6379 | 官方默认端口 |
| RustFS API / Console | 9000 / 9001 | 官方默认端口 |

## 本地环境迁移

本次是破坏性本地配置迁移。仓库不跟踪 `.env`，因此已有环境必须自行更新：

```dotenv
AGENT_SERVICE_PORT=8088
PARTNER_SERVICE_BASE_URL=http://localhost:8100
MARKETING_SERVICE_BASE_URL=http://localhost:8102
ORDER_SERVICE_BASE_URL=http://localhost:8104

# 三个业务服务各自的 .env
APP_PORT=8100 # partner-service
APP_PORT=8102 # marketing-service
APP_PORT=8104 # order-service
```

未配置覆盖变量时，所有服务会采用对应 `.env.example` 和代码默认值。不要保留旧
业务服务原先使用的 8089–8091 或 5190–5193 地址；它们不会作为业务服务兼容监听端口继续运行。8090/8091 已分配给新 mosaic-admin。

## 验证

```bash
pnpm check:ports
node --test scripts/check-port-allocation.test.mjs
docker compose -f docker-compose.cms.yml config --quiet
```

[CMS Compose](../docker-compose.cms.yml)只映射8086/8090且默认绑定loopback；保留的docker-compose.prod.yml使用8080/8086。端口登记表描述应用槽位，实际暴露以所选Compose为准。L2服务不能通过宿主机ports绕过Gateway。
