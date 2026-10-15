# Proposal

## Why

Portal已改用基座SDK；现有嵌入例子仍仅进程内存，不能证明使用者可扩展并拥有持久化业务。需要第二个独立应用实际接入页面/API/后台、权限及生命周期，作为后续应用开发Skill的可运行参考。

## What Changes

- 提供独立Mosaic Notes应用：自有SQLite迁移/记录、匿名发布页/API、受控管理CRUD/发布。
- 通过现有服务目录/Gateway接入C端zone和嵌入管理入口，使用SDK消费通用品牌、词条和身份；不用平台表或改Core业务路由。
- 真实浏览器/HTTP验证发布隔离、只读/越权、签名上下文、停用、应用重启和迁移幂等。
- 明确当前单entryType的两条目录登记方式、内部端口与派生密钥边界；不引入module loader。

## Capabilities

### New Capabilities

- `application-extension-reference`: 独立应用拥有数据迁移，通过现有契约接入基座，并可验证权限/持久化/发布。

### Modified Capabilities

- `gateway-route-declaration`: 明确框架无关的显式路由/授权处理器等价于Controller/装饰器，不要求外部应用依赖Nest。

## Impact

新增独立示例、workspace接线和验收脚本/指南。无Core表迁移、不恢复延期业务；应用开发Skill在此验证后另行封装。
