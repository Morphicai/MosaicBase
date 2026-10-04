# @optimus/client-sdk

Business SDK for articles, collections, dynamic content, i18n and HTTP requests. Authentication is provided by the independent `@optimus/auth-sdk`; this package does not expose an Auth client or Provider bridge.

```ts
import { createOptimusClient } from '@optimus/client-sdk';

const client = createOptimusClient({ apiBaseUrl: '/api', appId: 'portal' });
const articles = await client.article.list({ page: 1, pageSize: 10 });
```

Browser requests use the platform's HttpOnly Cookie through the host's API proxy. For login, session reads and subscriptions, use `@optimus/auth-sdk` directly or mount `@optimus/auth-ui`.

## 公开站点配置

`client.site.getConfig()` 读取 `GET /api/public/site`，返回 `@optimus/site-contract` 的公开展示字段。站点名称、首页、导航、页脚和 SEO 与认证配置独立；不会返回服务器秘密或管理员元数据。完整操作见[站点与 Portal](../../docs/public-build/SITE_AND_PORTAL.md)。
