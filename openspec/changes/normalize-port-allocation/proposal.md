# Proposal

## Why

现有端口只是把历史服务连续排在 8080/8082/8084/8086 之后，业务服务、demo 与 Vite
admin-app 又分别落在 8087-8091 和 5190-5193。一个服务没有稳定的前后端槽位，新增服务
容易撞号或产生新的例外；文档、服务目录、环境变量与实际运行也难以一起核对。

现在尚未有依赖这些旧端口的正式生产部署，适合一次性把全部既有应用迁移到规则化布局，
并保留 Gateway 不直接暴露 L2 端口的安全边界。

## What Changes

- 以连续两端口为一个应用槽位：偶数端口为应用主进程，奇数端口为其本地 admin-app、
  sidecar 或未来扩展保留；端口预留不等于必须向宿主机公开映射。
- 规范并迁移全部已有应用：
  - 平台槽位：Caddy `8080/8081`、optimus-ui `8082/8083`、optimus-api/Gateway
    `8084/8085`、optimus-next `8086/8087`、agent-service `8088/8089`。
  - L2 槽位：partner-service `8100/8101`、marketing-service `8102/8103`、
    order-service `8104/8105`；后续 L2 服务继续按下一个偶数槽位分配。
  - demo 槽位：zone-activity `8180/8181`、demo-activity `8182/8183`；后续 demo
    继续按下一个偶数槽位分配。
  - 开发运维工具：Adminer 从 `8083` 移到 `8200`；MySQL、Redis、MinIO 保留其行业默认端口。
- 将三个业务服务的 Vite admin-app 从 `5191-5193` 分别迁移到各自槽位的奇数端口；
  移除 5190 段作为应用端口的规则。
- 同步更新各服务默认监听值、环境变量样例、Docker `EXPOSE`、开发 Compose、服务目录
  seed/builtin 配置、Gateway target、验收脚本、测试 fixture 与用户/开发文档。
- 将端口分配改为可核验的单一声明，并加入静态检查，阻止新增监听端口、服务目录地址或
  Compose 映射偏离已分配槽位。
- **BREAKING**：本地开发直连地址、L2 服务内部监听端口、demo 地址、Adminer 地址与 Vite
  开发地址都会改变；开发者本机未跟踪的 `.env` 必须按新样例更新。

## Capabilities

### New Capabilities

（无）

### Modified Capabilities

- `partner-service`: 独立服务的默认监听端口从历史的 8089 迁移到分配给它的
  8100；该端口只作为开发与内部部署监听端口，浏览器入口仍由 Gateway 承载。

## Impact

- `docs/PORT_ALLOCATION.md`、`CLAUDE.md`、架构/安装文档与示例中的地址。
- `docker-compose.dev.yml`、`docker-compose.prod.yml`、Dockerfile 与 Caddy 配置。
- 各平台、L2、demo 服务的启动默认值、`.env.example`、Vite 配置及服务目录登记来源。
- 闭环脚本、E2E 配置、测试 fixture 与 CI；生产对外入口仍只保留既有 Gateway 路径，L2
  端口不得新增宿主机公网映射。
