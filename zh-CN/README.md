# Mosaic Base

[English](../README.md) · **简体中文** · [文档目录](../docs/README.md)

Mosaic Base 是可自部署的应用平台，内置 CMS、身份与权限。你可以直接发布网站内容，也可以通过网关接入自己的业务应用。

## 快速开始

安装 Docker 后，在本仓库的检出目录构建并启动单镜像。

```sh
docker build -f Dockerfile.single -t mosaic:local .

docker run -d --name mosaic --stop-timeout 120 \
  -p 127.0.0.1:8086:8086 -p 127.0.0.1:8090:8090 \
  -v mosaic-data:/data \
  -e SITE_PUBLIC_URL=http://127.0.0.1:8086 \
  -e MOSAIC_ADMIN_PUBLIC_URL=http://127.0.0.1:8090 \
  -e MOSAIC_OAUTH_ISSUER=http://127.0.0.1:8086 \
  -e MOSAIC_MCP_RESOURCE_URL=http://127.0.0.1:8086/mcp \
  mosaic:local
```

也可以直接用已发布镜像。跳过构建，把启动命令末尾的 `mosaic:local` 换成 `ghcr.io/morphicai/mosaic:1.2.0`。

1. 打开[后台初始化](http://127.0.0.1:8090/setup)，创建管理员。
2. 登录后台，再打开[首页](http://127.0.0.1:8086)。

1.2.0 支持内容发布和内置 Blog。操作见[内容指南](../docs/CONTENT.md#article-workflow)。

重建容器时保留 `mosaic-data`。配置域名、HTTPS、Coolify 或多容器部署见[自部署指南](../docs/SELF_HOSTING.md)。

## 开发入口

| 想做什么 | 看哪里 |
| --- | --- |
| 用 SDK 读取内容，或用 MCP 管理内容 | [SDK 与 MCP](../docs/SDK.md) |
| 接入自己的应用 | [应用集成](../docs/APPLICATIONS.md) · [Notes 示例](../examples/mosaic-notes/README.md) |
| 从仓库部署应用 | [应用发布](../docs/DEPLOY_APPLICATION_GUIDE.md) |
| 修改 Mosaic Base 源码 | [本地开发](../docs/ENVIRONMENT.md#local-startup) · [贡献指南](../CONTRIBUTING.md) |

仓库交付和内置 Blog 需要选用包含对应功能的构建。发布状态见[英文 README](../README.md#status--limitations)，许可见 [MIT](../LICENSE)。
