import type { FactoryContext } from '@mosaic-base/shell';
import { ContentEntriesSDK } from '../business/ContentEntriesSDK';

export function createSdk({ http }: FactoryContext) {
  if (!http) throw new Error('content.entries requires platform.http');
  return new ContentEntriesSDK(http);
}
