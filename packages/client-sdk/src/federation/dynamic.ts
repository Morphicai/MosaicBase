import type { FactoryContext } from '@mosaic-base/shell';
import { DynamicContentSDK } from '../business/DynamicContentSDK';
export function createSdk({ http }: FactoryContext) {
  if (!http) throw new Error('content.dynamic requires platform.http');
  const sdk = new DynamicContentSDK(http);
  return { getText: sdk.getText.bind(sdk), getHTML: sdk.getHTML.bind(sdk), getImage: sdk.getImage.bind(sdk), getURL: sdk.getURL.bind(sdk),
    dispose: () => sdk.clearCache() };
}
