# Partner Service

当前状态：**敬请期待，暂不开放**。默认安装与启动不登记此业务，管理后台不展示入口。源码和业务数据保留，后续完成独立验收后再接入。

独立合作方业务域，包含 partner、积分引擎和 external-task。平台身份、权限与资料通过共享 SDK/平台接口消费；管理应用通过服务目录和 Gateway 接入。

```sh
pnpm --filter @mosaic-base/partner-service migration:run
pnpm --filter @mosaic-base/partner-service dev
pnpm --filter @mosaic-base/partner-service test
```

开发端口 `8100`，管理前端槽位 `8101`。环境和结构管理见 [环境指南](../../docs/ENVIRONMENT.md)、[端口登记](../../docs/PORT_ALLOCATION.md)。

[积分引擎](src/business/points-engine/README.md)、[外部任务 API](src/business/external-task/EXTERNAL_TASK_API.md)、[平台架构](../../ARCHITECTURE.md)。
