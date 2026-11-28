import type { FactoryContext } from '@mosaic-base/shell';
import { DynamicContentSDK, type DynamicContentReader } from '../business/DynamicContentSDK';

function publicReader(sdk: DynamicContentSDK): DynamicContentReader {
  return {
    getText: sdk.getText.bind(sdk),
    getHTML: sdk.getHTML.bind(sdk),
    getImage: sdk.getImage.bind(sdk),
    getURL: sdk.getURL.bind(sdk),
    getJSON: sdk.getJSON.bind(sdk),
    query: sdk.query.bind(sdk),
    withLanguage: (language, options) => publicReader(sdk.withLanguage(language, options)),
  };
}

export function createSdk({ http }: FactoryContext) {
  if (!http) throw new Error('content.dynamic requires platform.http');
  const sdk = new DynamicContentSDK(http);
  return { ...publicReader(sdk), dispose: () => sdk.clearCache() };
}
