# @mosaic-base/server-sdk

服务端接入 Mosaic Base 的薄封装，包名为`@mosaic-base/server-sdk`；现有Optimus导出名保持当前契约。能力本体仍然是 HTTP API，SDK 只负责统一请求、
缓存和 service token 的标准签发方式。

当前workspace构建来源、SDK分工及运行检查见[接入入口](../../docs/SDK.md)。Portal `/docs/sdk/server` 提供当前中英示例；本包只在服务端使用，不将派生密钥或服务身份签发代码放入浏览器。

## 用户身份自省

```ts
const sdk = new OptimusServerSdk({
  baseUrl: process.env.OPTIMUS_API_URL!,
});

const identity = await sdk.introspect(userToken, "client");
const canManage = await sdk.hasPerm(adminToken, "marketing-service:activity:read");
```

## 嵌入管理页身份

新后台下发 120 秒服务限定身份；接入后端需固定配置自身 `serviceKey` 和专属派生密钥，并获 `auth:introspect` 授权。`sdk.introspect(token, "admin")` 默认将该 key 作为 audience。其他目标、目录停用及无入口权限返回 inactive，不能把入口权限当成业务写权限。

自省响应可含 `embed`（ownerKey/serviceKey/scope/trustLevel）与 `expiresAt`（Unix 秒）。缓存最长不超过身份有效期；默认 TTL 为 60 秒。对权限撤销或停用需要每次实时确认时用 `cacheTtlMs: 0`，否则变化最多延迟一个缓存 TTL。可运行例子见 [mosaic-service](../../examples/mosaic-service/README.md)，浏览器接入见 [admin-embed](../admin-embed/README.md)。

## 服务身份

服务在启动时使用**自己的派生密钥**本地签发短期令牌，再通过平台的
`/auth/introspect` 验证身份。平台主密钥永远不下发；密钥不要写进代码、数据库或日志：

```ts
const sdk = new OptimusServerSdk({
  baseUrl: process.env.OPTIMUS_API_URL!,
  serviceKey: "partner-service",
  serviceIdentitySecret: process.env.SERVICE_IDENTITY_SECRET!,
  serviceTokenExpiresIn: "5m",
});

// 参数是目标 audience，不是签发者身份；sub 永远固定为 partner-service
const token = sdk.getServiceToken("points-service");
const identity = await sdk.verifyServiceToken(token);
if (!identity.active) throw new Error("service token 无效或服务已下线");
```

`serviceKey` 必须是当前进程在服务目录中登记的 key，SDK 不接受调用方临时传入另一个
serviceKey。`getServiceToken(audience)` 的参数只表示目标服务。平台自省还会检查当前服务是否
`enabled`；服务下线后，尚未过期的旧 token 也会失效。`getServiceToken()` 返回
不带 `Bearer ` 前缀的 token，放入请求头时再拼接：

```text
Authorization: Bearer <token>
```

服务身份与 admin/client 用户身份是三种并列身份。service token 只表示“哪个服务
在调用”，不携带用户权限，也不替代用户 token 的委托调用。

## 服务间调用

```ts
const client = new OptimusServiceClient({
  gatewayUrl: process.env.OPTIMUS_GATEWAY_URL!,
  sdk,
});

await client.call({
  targetServiceKey: "points-service",
  scope: "points",
  path: "/grant",
  method: "POST",
  body: { uid: "u1", amount: 10 },
  idempotencyKey: "reward-event-123",
});
```

该调用只会访问 `/internal/points/grant`，不会暴露或接受业务服务 host/port。
