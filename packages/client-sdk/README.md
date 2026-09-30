# @optimus/client-sdk

Business SDK for articles, collections, dynamic content, i18n and HTTP requests. Authentication is provided by the independent `@optimus/auth-sdk`; this package does not expose an Auth client or Provider bridge.

```ts
import { createOptimusClient } from '@optimus/client-sdk';

const client = createOptimusClient({ apiBaseUrl: '/api', appId: 'portal' });
const articles = await client.article.list({ page: 1, pageSize: 10 });
```

Browser requests use the platform's HttpOnly Cookie through the host's API proxy. For login, session reads and subscriptions, use `@optimus/auth-sdk` directly or mount `@optimus/auth-ui`.
