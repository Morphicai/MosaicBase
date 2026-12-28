# Proposal

## Why

Mosaic Base 已能按路径把一个 Portal 上的请求分发给多个应用。部署者接入多个域名后，还需要为每个域选择默认应用，并复用现有页面入口提供原路径或根路径访问。

## What Changes

- 在现有页面命名空间前增加完整 Host 与外部路径的映射。每个启用的映射域配置一个默认应用，可同时挂载子路径、已登记资源和公开页面别名。
- 映射引用已批准的 Page Zone 或平台既有 Default Site。服务目录继续管理应用身份、内部路径、上游和权限。
- 管理员可直接发布映射或批准应用方申请。域配置的改绑、停用和回滚按 Host 生效并留审计。
- Portal 与 Gateway 对页面、资源和已开放的平台入口使用同一裁决。既有主域继续使用原路径规则。
- 先交付 Mosaic Base 通用能力，由 Morphix Dev 验证。DNS、TLS、独立官网交付和新域上的 Commerce 登录支付分别沿各自流程推进。

## Capabilities

### New Capabilities

### Modified Capabilities

- `c-end-page-namespace` 增加按 Host 发布和分发页面的要求，明确原路径登记、保留入口和兜底规则的适用范围。
- `portal-content-rendering` 明确多域挂载下的公开 URL、索引和语言路径行为。

## Impact

- Core 服务目录、Gateway 和 Portal 负责发布及请求裁决。Admin 服务管理提供配置和审核入口。
- 改变对外前缀的应用可以通过公共挂载信息生成链接与资源地址。沿用原路径的应用继续复用现有页面和业务 API。
- [设计报告](../../../../docs/public-build/PORTAL_MULTI_DOMAIN_DESIGN_REPORT.html) · [需求入口](../../../../docs/public-build/COMMERCE_AND_MULTI_DOMAIN_REQUIREMENTS.md)
