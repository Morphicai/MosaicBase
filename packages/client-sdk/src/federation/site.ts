import type { FactoryContext } from '@mosaic-base/shell';
import { SiteSDK } from '../business/SiteSDK';
export function createSdk({ http }: FactoryContext) {
  if (!http) throw new Error('site.config requires platform.http');
  const sdk = new SiteSDK(http);
  return { getConfig: sdk.getConfig.bind(sdk), getExtensions: sdk.getExtensions.bind(sdk) };
}
