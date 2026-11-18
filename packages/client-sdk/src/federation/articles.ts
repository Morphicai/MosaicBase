import type { FactoryContext } from '@mosaic-base/shell';
import { ArticleSDK } from '../business/ArticleSDK';
export function createSdk({ http }: FactoryContext) {
  if (!http) throw new Error('content.articles requires platform.http');
  const sdk = new ArticleSDK(http);
  return { list: sdk.list.bind(sdk), getById: sdk.getById.bind(sdk), getBySlug: sdk.getBySlug.bind(sdk), getPreview: sdk.getPreview.bind(sdk), search: sdk.search.bind(sdk) };
}
