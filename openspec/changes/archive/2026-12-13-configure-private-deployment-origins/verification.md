# 验证记录

## 显式源站 URL

最终契约由开发者在 `mosaic.app.yaml` 用 `origins` 指定源站。下方 DNS 调整作为 Morphix dev 的现有网络配置保留。先前自动分配版本创建的 alpha 部署 `11` 已通过 MCP 复查，GitHub 提交 `878f6c226a17a1520cb111c15cfe5f4242513cd0`、运行身份和 Portal 审批一致。

- 平台定向回归 388 项，Admin 测试 92 项，两端类型检查、文档检查和 OpenSpec 严格校验通过。主会话另核对了只声明源站时的 Docker 名、IPv4、IPv6、HTTPS 解析，以及 63 项 Core 定向测试和 2 项 Admin 定向测试。
- 独立 beta 验收分支 `mosaic-private-origin-beta` 已推送提交 `9ebd0bc2bb81a21e71b70bf6dc9cf730c8cf0e85`。该版本的显式源站为 `http://mosaic-explicit-beta.apps.dev.example.test`，Coolify 首个代理域名为 `mosaic-proxy-beta.apps.dev.example.test`，用于核对运行回读选择。
- Morphix dev 已切换到 `2b4f650d-explicit-origins-b047b173b020`。Core/Admin 均健康。回滚备份位于 `<internal evidence path>`，含 Compose、PostgreSQL、JWKS 和 SHA-256 清单。当前版本未增加数据库迁移。
- 通过 MCP 登记并提交 beta 部署 `12`，Coolify 回执 `slrebvdj0tod2agnetrgoxaw`。Coolify 容器健康，Traefik 生成两条声明域名规则，应用未发布宿主端口。服务目录明确使用 `origins.default`，运行身份与提交 `9ebd0bc2bb81a21e71b70bf6dc9cf730c8cf0e85` 一致。用户在 Admin 审批 `/mosaic-private-origin-beta/*` 后，Portal 从 404 变为 200，运行和审批均指向部署 `12`。
- 原 alpha、`/morphix-marketing`、`/mosaic-base` 与 `/blog` 在新镜像上线后均返回 200。Target `1` 的列表响应已不包含旧私网源站配置，历史 alpha 回读仍为 `verified`。

## Morphix dev 私网 DNS

首尔 Coolify 私网代理监听 `<internal address>:80`，Core 与 Coolify 应用位于不同 Docker 网络。现有 `coredns` 服务通过 `<internal address>:53` 提供解析。已新增 `apps.dev.example.test` 权威子区，通配 A 指向 `<internal address>`。沿用原 DNS 容器，并在 Morphix dev Core 的 Compose 覆盖配置中指定该解析器。

- 临时 DNS 实例复用线上镜像摘要。验证两个新名字的 UDP、TCP 响应都为 `<internal address>`，并比较已有 `build.example.test` 和转发的 `coolify.example.test`。
- DNS 初次切换脚本在容器就绪前执行查询，触发原配置回滚。再次切换后独立核对运行容器及线上 DNS，两个测试名解析正常，原区与转发结果正常。生效配置的回滚快照为 `<internal evidence path>`。
- dev Core 恢复健康后，通过其实际容器解析器验证两个新名字以及 `coolify.example.test` 和 `github.com`。既有营销、Mosaic Base 和 GitHub E2E 的源站健康检查返回 200。Core Compose 回滚快照为 `<internal evidence path>`。
- 从 Core 访问两个经线上 Coolify Traefik 转发的隔离探针，`mosaic-private-probe-alpha-1797135659.apps.dev.example.test` 和 `mosaic-private-probe-beta-1797135659.apps.dev.example.test`。两条请求各自读取到对应探针的 JSON 应用标识及 `ok` 健康响应，无宿主端口发布。已清除探针容器。此步骤验证私网 DNS 与代理基建。自动分配、真实部署证明与 Portal 审批由后续平台验收覆盖。

## 回滚

若需回滚，先恢复 dev Core 的 Compose 覆盖文件并只重建 Core，确认已发布源站可达。确认没有环境使用新子区后，再恢复 CoreDNS 的 `Corefile` 并重启解析器。上述两份备份都保存 SHA-256 清单。
