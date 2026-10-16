# Marketing Service

当前状态：**敬请期待，暂不开放**。默认安装与启动不登记此业务，管理后台不展示入口。源码和业务数据保留，后续补齐管理页和独立验收后再接入。

独立营销业务域，包含活动、预约和相关业务接口。管理页面、权限与 API 通过服务目录和 Gateway 接入，业务能力以服务端 Controller 为准。

```sh
pnpm --filter @mosaic-base/marketing-service migration:run
pnpm --filter @mosaic-base/marketing-service dev
pnpm --filter @mosaic-base/marketing-service test
```

开发端口 `8102`，管理前端槽位 `8103`。环境和结构管理见 [环境指南](../../docs/ENVIRONMENT.md)、[端口登记](../../docs/PORT_ALLOCATION.md)。

[预约接口](src/business/appointment/API_DOCUMENTATION.md)、[平台架构](../../ARCHITECTURE.md)、[Gateway 契约](../../docs/GATEWAY_SCOPE_ROUTING.md)。
