import type { FactoryContext } from '@mosaic-base/shell';
import { I18nSDK, type I18nOptions } from '../business/I18nSDK';

export function createSdk({ http, options }: FactoryContext) {
  if (!http) throw new Error('i18n.messages requires platform.http');
  const sdk = new I18nSDK(http, options as I18nOptions | undefined);
  return {
    load: sdk.load.bind(sdk), loadResolved: sdk.loadResolved.bind(sdk), loadExact: sdk.loadExact.bind(sdk), t: sdk.t.bind(sdk),
    clearCache: sdk.clearCache.bind(sdk), refresh: sdk.refresh.bind(sdk), refreshExact: sdk.refreshExact.bind(sdk),
    resolveText: sdk.resolveText.bind(sdk),
    dispose: () => sdk.clearCache(),
  };
}
