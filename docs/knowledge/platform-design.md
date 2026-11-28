---
type: Architecture
title: Mosaic Base 平台设计与边界
description: 说明默认服务、业务应用和访问路径分别由谁负责。
tags: [architecture, gateway, deployment]
sources:
  - id: architecture
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/ARCHITECTURE.md
  - id: routing
    resource: https://github.com/Morphicai/morphixai-cms/blob/main/docs/GATEWAY_SCOPE_ROUTING.md
---

# 平台设计与边界

默认安装有四个容器：Core 管内容、身份权限、服务目录、网关和部署编排；Portal 提供 C 端入口；Default Site 在内网 8184 渲染页面；Mosaic Admin 提供管理界面、审批和嵌入业务管理页。Gitea 是可选的代码托管服务，Coolify 是应用构建与运行目标。两者不属于默认运行组合。[^architecture]

独立应用拥有自己的业务代码、数据和迁移，通过项目公开的 SDK、Gateway 或平台 HTTP API 消费能力。浏览器访问 Portal 或 Admin；业务服务间走公开约定的服务身份和授权。多种入口可以指向同一个运行实例。不要直接连接平台数据库或把业务服务端口当作公开入口。[^routing]

默认首页是 `/`。Portal 按原路径分发，Zone 的路径和实现由应用注册者负责。需要多语言 URL 时，应用可以显式登记相应路径，并自行负责选语言、导航及索引。Cookie 或 Header 作为语言偏好的平台约定尚未制定。

了解如何配置和核实这些入口：[管理后台操作](admin-workflows.md) · [开发独立应用](application-development.md)。

[^architecture]: https://github.com/Morphicai/morphixai-cms/blob/main/ARCHITECTURE.md
[^routing]: https://github.com/Morphicai/morphixai-cms/blob/main/docs/GATEWAY_SCOPE_ROUTING.md
