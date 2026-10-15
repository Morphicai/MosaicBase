# Proposal

## Why

后台/API/SDK的0–8板块已逐项验收，但Portal公开内容仍重复实现HTTP协议，资料页仍请求延期业务。先把现有C端作为基座参考应用收口，供独立扩展与后续Skill复用真实契约。

## What Changes

- Portal首页/博客/SEO通过公开业务SDK消费站点和文章，保留请求级去重、语言/404/故障与发布隔离。
- 应用拥有接入配置与页面，公开读取不携带用户Cookie；动态词条SSR保持无跨请求陈旧缓存，CSR仍独立消费。
- 资料页使用AuthSDK身份/重新读取/退出，移除延期合伙人/积分和死演示链接，保留真实资料字段与文档入口。
- 补严格SDK业务信封验证，不把HTTP200业务失败当成功；仓库消费者/测试同步，无旧调用别名。
- 当前文档明确可扩展边界；下个独立变更验证第二个持久化应用，再沉淀Skill。

## Capabilities

### Modified Capabilities

- `portal-content-rendering`: 参考应用通过SDK展示真实站点/内容，资料页不依赖延期业务。
- `client-sdk`: 公开站点/文章读取校验成功业务信封。

## Impact

Portal应用接入/公开取数/资料、业务SDK与其测试、当前使用文档和真实浏览器回归。无平台表迁移、无module loader、无恢复延期业务。
