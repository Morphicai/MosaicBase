// Consumer-owned facade; SDK itself never creates an import-time singleton.
export { ArticleSDK } from '@mosaic-base/client-sdk';
export type { Article, ArticleListQuery, ArticleListResponse } from '@mosaic-base/client-sdk';
export { articleSDK } from '../client';
