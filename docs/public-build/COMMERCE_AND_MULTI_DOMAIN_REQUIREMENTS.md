# Mosaic Commerce 与 Portal 多域名需求入口

## Commerce

Commerce 随 Mosaic 交付，使用独立订单镜像与 Gateway。下一阶段以业务方自管目录为首个接入模式，重点交付商品和订单扩展字段、前端与服务端 SDK，以及独立 Mock 交易闭环。 [当前 Commerce 产品需求](COMMERCE_EXTENSIBLE_TRANSACTION_REQUIREMENTS.md)

已有设计与验收参考。 [内置 Commerce 设计](COMMERCE_BUILT_IN_DESIGN.md) · [供应商服务与 MF 接入](COMMERCE_PROVIDER_MF_DESIGN.md) · [Mock 验收](../../openspec/changes/archive/2026-12-16-strengthen-commerce-provider-foundation/tasks.md)

## 同一 Portal 挂载多域名

### 首轮需求

- `www.morphix.app` 的首页进入官网，`blog.morphix.app` 的首页进入博客。两个应用独立发布，共用同一个 Portal 公网入口。
- 沿用现有 DNS 服务商和入口代理。DNS 将域名指向统一入口，入口代理负责 HTTPS，Mosaic 负责把已接入域名挂载到应用。首轮使用两个自有子域名。
- 管理员沿用现有子应用登记流程管理域名绑定、路径、启用和停用。域名完成 DNS 和 HTTPS 接入后，切换应用通过平台配置生效，无需修改 DNS 或重新部署 Portal。
- 页面及静态资源按域名归属分发，平台保留的 API、认证与资源入口仍按已配置的访问规则工作。域名停用、解绑或无法匹配时，用户看到可预期的未挂载或错误页面。

### 访问闭环

`现有 DNS → 统一入口与 HTTPS → Portal / Gateway 按域名和路径匹配 → 服务目录中已启用的应用 → 页面和静态资源`

现有 Portal 可以按路径动态分发，新增需求是在同一个公开入口下区分不同域名。后续如需批量开通自有子域名，可以用现有 DNS 服务商的通配解析和入口证书配置。开发者自有域名的归属验证和证书自动化在该需求明确后再安排。 [服务目录与应用接入](../APPLICATIONS.md) · [当前 Portal 部署方式](../../packages/portal/README.md) · [页面命名空间规范](../../openspec/specs/c-end-page-namespace/spec.md)

### 首轮验收

| 验收场景 | 通过条件 |
| --- | --- |
| 官网和博客独立挂载 | 两个域名通过同一个 Portal，首页、深链接和静态资源进入各自应用，平台保留入口仍可访问。后台调整绑定后，通过真实请求验证生效和停用结果 |

实施前确认官网与博客的登录需求、旧路径的重定向策略和未匹配路径的兜底行为。

## 历史资料

独立 Paddle Provider 的旧方案、原实施清单和沙箱验收详见 [原型归档](../../openspec/changes/archive/2026-12-16-add-commerce-paddle-payments/verification.md)。
