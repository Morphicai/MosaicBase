# Proposal

## Why

自带 Better Auth 当前只暴露邮箱密码和三种社交登录，不能覆盖常用产品接入；供应商和平台适配器重复维护方式名单，增加扩展成本。

## What Changes

- 将常用社交方式扩展到 Google、GitHub、Microsoft、Apple、Facebook、Discord、GitLab、LinkedIn、X、微信网站、Slack、TikTok、LINE、Twitch、Spotify、Reddit、Notion、Zoom。
- 增加用户名密码、邮箱验证码、Magic Link、手机验证码和 Passkey；补齐邮箱验证和密码找回。
- 供应商管理面提供 SMTP、Twilio 短信和各方式配置；发送通道未就绪时不开放依赖方式。密钥继续加密、只写。
- 由供应商统一维护方法目录，适配器按已部署运行协议消费，平台无需逐一声明社交品牌。
- 完成配置、发布、真实库认证、签名方法证明和业务会话的自动化验证；外部真实授权及投递单独记录实际证据。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `better-auth-provider-service`: 常用方式、投递配置、托管界面、方法证明和独立迁移。
- `auth-provider-extension`: 供应商动态方式目录在已部署 Driver 范围内执行。

## Impact

Better Auth 微服务、供应商适配器、配置面板、契约、统一 TypeORM 迁移、文档与测试。SDK 保持 form/redirect/custom-ui 协议。本轮新增方式统一由供应商页面托管，经标准 OIDC 返回平台。添加官方 Passkey、邮件发送及浏览器构建依赖。
