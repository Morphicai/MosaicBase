# Proposal

## Why

企业客户（B 端租户）要求员工用公司自己的身份源登录：企业 A 连它的 Entra ID、企业 B 连它的 Keycloak。平台已有 `generic-oidc` Driver 与 Realm/Connection 模型，协议接入能力齐备，但登录入口仍是"用户在一堆登录方式里自己选对企业 IdP"，缺少 B 端的标准体验与管控：按邮箱域名自动路由到企业 IdP（identifier-first），以及租户级强制 SSO（本租户账号禁止绕过 IdP 走本地凭据）。SAML 2.0 与 SCIM 属老牌/重型企业能力，本变更明确不做，未来按真实客户需求单独立项。

## What Changes

- Connection 增加**登录域名声明**（如 `corp.com`）：一个企业 IdP Connection 声明自己承接的邮箱域名，仅 client 入口域参与路由；同城启用中的 Connection 之间域名唯一，配置变更走现有控制面校验与审计。
- 新增**标识符优先发现**公开端点：用户先输入邮箱，平台按域名匹配已启用、未归档的 client 域 Connection，命中则返回该 Realm+Connection 的 SSO 路由，未命中回落现有登录方式；应答只取决于域名配置，不泄露账号是否存在，并按 IP 限流。
- 新增**租户级强制 SSO**：域名可标记为 enforced。命中 enforced 域名的账号，入口层只提供 SSO 路由，服务端在统一认证链路内拒绝其通过本地密码等非强制 Connection 建立会话或绑定该域名邮箱标识，返回稳定业务错误码 `ssoRequired`。
- 登录面板（auth-ui/AuthPanel）增加 identifier-first 步骤：先收集邮箱、调用发现端点、命中即跳转企业 IdP，未命中展示该 Realm 现有登录方式；enforced 域名不展示本地凭据表单。
- 管理后台 Connection 配置增加登录域名与 enforced 编辑，冲突与非法域名在保存时拒绝。
- 真实 IdP 联调（Entra ID 免费租户 + 自托管 Keycloak，均走 generic-oidc）作为仓库外验收任务，不阻塞仓库内验收与归档，与飞书联调同一模式。

明确不做：SAML 2.0 Driver、SCIM 2.0 provisioning、管理端（admin 入口域）域名路由、逐厂商专用 Driver（Google Workspace/Okta 等一律走 generic-oidc）。

## Capabilities

### New Capabilities

- `tenant-sso-domain-routing`: 企业租户按邮箱域名把登录路由到自带 OIDC 身份源：Connection 登录域名声明与唯一性、标识符优先发现端点的应答与防枚举语义、enforced 域名的强制 SSO 拦截（入口层与服务端双层）。

### Modified Capabilities

- `auth-control-plane`: Connection 配置面增加登录域名（domains）与 enforced 标记的创建/更新校验、跨 Connection 唯一性拒绝与审计。
- `unified-auth-chain`: 统一认证链路增加 `ssoRequired` 拦截——命中 enforced 域名的账号不得经非强制 Connection 完成登录/注册/标识绑定，拦截发生在会话签发之前。

## Impact

- **optimus-api** `system/client-auth`：新增发现端点（匿名、限流）；运行时 complete/register 链路增加 enforced 域名拦截；控制面 Connection 写入校验域名格式与唯一性；复用现有限流与业务错误码机制。
- **auth-sdk**：Client 增加 discover 方法；**auth-ui**：AuthPanel 增加 identifier-first 步骤（SDK 与 React 解耦保持不变）。
- **mosaic-admin**：auth-workspace 的 Connection 对话框增加域名/enforced 字段与中英文文案；展示层按 catalog manifest 扩展。
- **文档**：新增租户 SSO 域名路由使用说明并登记 docs/README.md；配置契约只写 key 名。
- **数据库**：域名存 Connection `public_config`（simple-json，已存在），发现查询基于启用中 client 域 Connection 的内存目录与缓存，不新增表或迁移。
- **不涉及**：Provider Driver 协议实现、密钥存储、会话签发格式均无改动；admin 入口域行为不变。
