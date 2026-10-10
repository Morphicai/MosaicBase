# Verification

2026-10-10，使用独立 SQLite、真实 Core 和新后台进程；不修改开发库和实际供应商凭据。

- 管理 BFF：13 项 HTTP 测试通过，含普通用户即使具备 auth 权限仍不能访问超级管理员控制面、未知路径拒绝、跨站写拒绝和 SQLite 数字 ID 转换。
- Core：5 套件、38 项定向测试通过。后台类型检查通过；API 全库类型检查的 fast-check 版本问题仍在独立债务中。
- `MOSAIC_ACCEPTANCE_PHASE=auth mx-env run --no-global -- node packages/mosaic-admin/scripts/foundation-acceptance.mjs`：9 项浏览器/真实 SDK 检查通过。来源创建/检查、用户目录创建、项目发布、匿名 public-config、AuthSDK 原生注册/登录、停用吊销、新登录拒绝、归档恢复暂停、360px 及普通管理员拒绝。
- 后台中英静态文案使用本地 JSON；使用 shadcn 默认组件。公开方法标签读取当前 SDK 的 name 字段。

排查结论：SQLite 的生成 ID 是数字而管理写 DTO 要求字符串，统一在 BFF 边界转换。Nest 校验异常使用 message 数组，错误适配同时支持实际 msg/message，避免只有泛化提示。这些行为已落 HTTP 回归测试与当前接入说明。

未覆盖：真实云社交授权、邮件/SMS 投递、Better Auth 远程服务的设置写入与实际秘密轮换。本轮保留供应商配置、检查、方式目录、版本化 settings 和生命周期接口，不能将本地原生验收称为所有供应商验收。
