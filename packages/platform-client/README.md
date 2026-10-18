# @mosaic-base/platform-client

调用 Mosaic Base 平台能力（OSS 上传 / 短链 / 环境信息）的服务端客户端。零第三方依赖，Node 18+。

在这之前，每个子服务都自己读一遍 optimus-api 的 controller 源码、写一份 fetch 封装。
本包把契约收在一处：路径、请求体格式、响应解包、字段名不一致，都不需要消费方再操心。

当前以workspace及实际构建制品为来源，不假设对应版本已公开发布到npm。包选择、服务端边界和文档示例检查见[SDK接入入口](../../docs/SDK.md)，在仓库根构建：

```bash
pnpm --filter @mosaic-base/platform-client build
```

```ts
import { randomUUID } from "node:crypto";
import { PlatformClient, extractClientToken } from "@mosaic-base/platform-client";

const platform = new PlatformClient({ baseUrl: process.env.MOSAIC_API_URL! }); // 如 http://core:8084/api

// 上传（以发起者用户的身份；显式重试应复用 operationId）
const operationId = randomUUID();
const token = extractClientToken(req)!;
const media = await platform.uploadFile(
    { buffer: file.buffer, mimetype: file.mimetype, originalname: file.originalname },
    { token, uploadId: operationId, business: "external-task-proof" },
);

// 私有媒体保留会话校验；不要把 contentUrl 当作匿名公开链接
const content = await platform.downloadFile(media.id, { token });

// 短链
const link = await platform.createShortLink({ token, target: { activity: "a1" }, remark: "推广渠道" });

// 环境信息（匿名，结果按 TTL 缓存）
const { rootDomain } = await platform.getEnvironment();
```

## 三件容易踩的事

**1. 短链返回的是站点根相对路径，不是绝对 URL。**
`createShortLink()` 给的 `url` 形如 `/public/short-link/resolve/<token>`。本包不替你拼域名——
该用哪个域名取决于分发渠道（站内 / 短信 / 二维码），拼错域名的短链比没有短链更糟。
需要绝对地址时用 `getEnvironment().rootDomain` 自己拼。

**2. 上传结果区分公开地址与私有内容。**
客户端上传固定为 `client-media` 用途和私有访问，返回 `id`、`contentUrl`、可选 `thumbnailContentUrl`、`storageId/storageName/storageState`、文件类型和大小。使用 `downloadFile(id, { token, variant })` 读取真实字节，仍校验用户、realm和连接状态。SDK不暴露供应商密钥或原始记录，也不选择bucket/provider。`publicUrl`仅在平台明确返回公开媒体时存在。

**3. 错误分两类，重试策略不同。**
- `PlatformApiError`：平台**返回了**响应但业务失败（带 `endpoint` / `status` / `code`）。应按状态处理；409表示操作冲突或仍在进行，503可能保留待清理操作
- 其他错误（`TypeError: fetch failed`、`TimeoutError`）：没能问到平台。原样抛出，显式重试沿用同一 `uploadId`，不要生成另一个操作或换连接

## 为什么不依赖 @mosaic-base/server-sdk

本包封装的三个能力，两个要求 `@ClientUserAuth()`（也就是发起请求那个**用户**的
clientAccessToken），一个匿名，**没有一个吃 service token**。加个依赖只为了"看起来分层正确"，
会引入一个当前用不上的运行时依赖。

等出现按 grant 授权的服务身份接口（如按 uid 查用户资料）时再加，且首选由消费方
把 `server-sdk` 签好的 token 传进来，而不是本包反向依赖它。

身份自省（`introspect` / `getServiceToken` / `verifyServiceToken` / `hasGrant`）在
`@mosaic-base/server-sdk`，两个包职责分开：那个管"你是谁"，这个管"帮我做件事"。

## 强制约束

裸写 fetch 直接调这些平台接口会被 CI 拦下（`pnpm check:sdk-usage`）。
规则只对新增/修改的代码生效，存量违规不追溯。

## 开发

```bash
pnpm build   # tsc
pnpm test    # 先编译，再用 node 原生 test runner 跑 dist
```

## 多连接与失败恢复

上传位置由Core按固定的client-media用途选择；SDK不传provider、bucket或对象键。之后读取始终按文件登记的连接定位，切换默认连接不会改写历史地址。

`PlatformApiError`除HTTP `status`和业务 `code`外，可携带安全的`failureCode/operationId`。网络响应丢失时复用相同uploadId；409可能表示操作进行中，503的`UPLOAD_CLEANUP_PENDING/UPLOAD_RESULT_UNKNOWN`表示尚未确认可用，应保留操作身份并等待或由存储管理员处理。完成结果至少保留24小时。

`STORAGE_WRITE_REJECTED`表示上游明确拒绝写入。管理员修正权限或凭据后，可明确开启新的上传操作；SDK不会悄悄替换旧操作的连接/修订。已成功后被删除的文件不会因旧uploadId重发自动重建。
