# deploy-demo:部署闭环演示应用

部署控制面（openspec `deployment-control-plane`）验证「开发 → 注册 → 触发部署 →
healthy」全链所用的最小靶应用：Node 22 单文件、零依赖、带健康检查。

| 文件 | 作用 |
| --- | --- |
| `server.mjs` | 零依赖 HTTP 服务：`/healthz` 供探针判定，`/` 回 JSON 计数 |
| `Dockerfile` | `node:22-alpine` 单阶段构建（manifest `build.pack: dockerfile`） |
| `mosaic.app.yaml` | 部署声明：域名/端口/健康检查/代码源定位（部署参数唯一事实源） |

## 本地运行

```sh
node server.mjs            # 监听 3100(PORT 可覆盖)
curl localhost:3100/healthz
```

## 在闭环验证中的位置

1. 代码推送到内置 forge（Gitea sidecar）的仓库；`mosaic.app.yaml` 的
   `source.url` 指向该仓库的 SSH 克隆地址（Deploy Key 通道）。
2. `scripts/deploy-loop-walkthrough.mjs --manifest examples/deploy-demo/mosaic.app.yaml`
   完成注册与授权，`--trigger` 触发真实部署。
3. `deploy/probe.mjs --level deploy` 验证部署健康与域名暴露。

`source.url` 的默认值匹配内置 forge 的 compose 默认（`host.docker.internal:2224`）；
换实例时按 Gitea 仓库页显示的 SSH 地址改一行即可。
