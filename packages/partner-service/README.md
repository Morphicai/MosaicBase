# Partner Service

独立合作方业务域，包含 partner、积分引擎和 external-task。平台身份、权限与资料通过共享 SDK/平台接口消费；管理应用通过服务目录和 Gateway 接入。

```sh
pnpm --filter @optimus/partner-service migration:run
pnpm --filter @optimus/partner-service dev
pnpm --filter @optimus/partner-service test
```

开发端口 `8100`，管理前端槽位 `8101`。环境和结构管理见 [环境指南](../../docs/ENVIRONMENT.md)、[端口登记](../../docs/PORT_ALLOCATION.md)。

[积分引擎](src/business/points-engine/README.md)、[外部任务 API](src/business/external-task/EXTERNAL_TASK_API.md)、[平台架构](../../ARCHITECTURE.md)。
