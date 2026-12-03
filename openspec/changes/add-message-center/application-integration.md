# 独立应用接入消息中心

## 直接发送业务消息

管理员在「消息中心 → 发送」为当前环境的邮件、短信各选择一条默认连接，并为应用授予 `messaging:send-direct`。应用后端准备好消息内容后调用 `sendEmail` 或 `sendSms`。可在发送页的「SDK 代码」中编辑并运行一条同形的调用，验证后复制到自己的服务端代码中。

```ts
import { MosaicServerSdk } from "@mosaic-base/server-sdk";

const mosaic = new MosaicServerSdk({
  baseUrl: "https://mosaic.example.test/api",
  serviceKey: "reporting",
  serviceIdentitySecret: process.env.SERVICE_IDENTITY_SECRET,
});

const email = await mosaic.sendEmail({
  to: report.ownerEmail,
  subject: "报告已完成",
  text: `《${report.title}》已生成。`,
  idempotencyKey: `report-email:${report.id}:${report.revision}`,
});

const sms = await mosaic.sendSms({
  to: report.ownerPhone, // 带国家区号的 E.164 号码
  text: "报告已完成，请到后台查看。",
  idempotencyKey: `report-sms:${report.id}:${report.revision}`,
});
```

HTTP 入口是 `POST /api/manage/messaging/self/direct/email` 和 `POST /api/manage/messaging/self/direct/sms`。请求字段与 SDK 一致，使用服务令牌和 `X-Mosaic-Audience: mosaic-internal`。需要查询时，授予 `messaging:read` 后调用 `getMessage(messageId)`。应用看到的是自己提交的消息。

业务方负责准备纯文本，包括语言和替换变量。同一条业务消息重试时沿用原幂等键和原内容。`accepted` 表示供应商已经受理，`delivered` 表示已获得送达确认。

## 使用 Core 中已配置的场景和模板

1. 在应用管理中授予服务 `messaging:send`。需要查询时再授予 `messaging:read`。
2. 由有权限的管理员确认 Core 已启用业务场景，例如 `report-ready`，并通过 `/api/system/messaging/scenes/:key/grants` 将它授权给应用。[Core 配置说明](provider-configuration.md#已有场景与-core-管理接口)
3. 应用后端使用已配置的服务身份，通过平台入口发送。部署给应用提供自身专属的服务身份密钥。

```ts
import { MosaicServerSdk } from "@mosaic-base/server-sdk";

const mosaic = new MosaicServerSdk({
  baseUrl: "https://mosaic.example.test/api",
  serviceKey: "reporting",
  serviceIdentitySecret: process.env.SERVICE_IDENTITY_SECRET,
  timeoutMs: 12_000,
});

const sent = await mosaic.sendMessage({
  sceneKey: "report-ready",
  recipient: report.ownerEmail,
  variables: { reportName: report.title },
  locale: report.ownerLocale,
  idempotencyKey: `report-ready:${report.id}:${report.revision}`,
});
const status = await mosaic.getMessage(sent.messageId);
```

HTTP 入口是 `POST /api/manage/messaging/self/messages` 与 `GET /api/manage/messaging/self/messages/:messageId`。发送正文与 SDK 输入一致。两条接口均使用 `Authorization: Bearer <service token>` 和 `X-Mosaic-Audience: mosaic-internal`。结果在 `data` 下返回 `messageId`、`state` 和单独的 `accepted` 状态。应用只读取自己的消息。

相同业务事件重试使用同一个幂等键和相同输入。收到未知结果时用原消息 ID 查询。启用状态、发件人、供应商、模板版本和回执地址均由 Mosaic 管理。
