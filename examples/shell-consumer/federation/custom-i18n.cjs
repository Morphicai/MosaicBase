// A separately built provider reusing the domain reader, not a consumer fallback.
const { I18nSDK } = require('../../../packages/client-sdk/dist/business/I18nSDK');
exports.createSdk = ({ http }) => {
  if (!http) throw new Error('Custom translations require platform.http');
  const sdk = new I18nSDK(http, { cacheTtlMs: 0 });
  return {
    async load(namespace, locale) {
      const messages = await sdk.load(namespace, locale);
      return Object.fromEntries(Object.entries(messages).map(([key, value]) => [key, `Custom · ${value}`]));
    },
    async t(namespace, key, locale) { return (await this.load(namespace, locale))[key] ?? key; },
    clearCache: () => sdk.clearCache(), dispose: () => sdk.clearCache(),
  };
};
