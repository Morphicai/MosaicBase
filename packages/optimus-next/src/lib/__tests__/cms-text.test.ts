import { cmsText, resolvePortalText } from '../cms-text';
import { uiText } from '../ui-text';
import { I18nSDK } from '@optimus/client-sdk';
jest.mock('@optimus/client-sdk', () => ({ BaseHttpService: jest.fn(), I18nSDK: jest.fn().mockImplementation(() => ({ load: jest.fn() })) }));
const reader = () => (I18nSDK as unknown as jest.Mock).mock.results[0].value;
it('Portal uses the SDK with a relative key and keeps locale unchanged', async () => {
  reader().load.mockResolvedValue({ 'blog.searchPlaceholder': 'CMS English' });
  const text = resolvePortalText(await cmsText('en-US'), uiText('en-US'));
  expect(reader().load).toHaveBeenCalledWith('portal', 'en-US'); expect(text.searchPlaceholder).toBe('CMS English');
});
it('unknown target languages are not silently coerced to English', async () => {
  reader().load.mockResolvedValue({}); await cmsText('ja-JP'); expect(reader().load).toHaveBeenCalledWith('portal', 'ja-JP');
});
it('transport failures preserve built-in text', async () => {
  reader().load.mockRejectedValue(new Error('offline'));
  expect(resolvePortalText(await cmsText('en-US'), uiText('en-US')).searchPlaceholder).toBe(uiText('en-US').searchPlaceholder);
});

it.each(['http://gateway.test', 'http://gateway.test/api/'])('SSR accepts the configured Gateway/API base %s and reads current copy', endpoint => {
  const previous = process.env.OPTIMUS_GATEWAY_URL;
  process.env.OPTIMUS_GATEWAY_URL = endpoint;
  try {
    jest.isolateModules(() => {
      const sdk = require('@optimus/client-sdk');
      require('../cms-text');
      expect(sdk.BaseHttpService).toHaveBeenCalledWith(expect.objectContaining({ baseURL: 'http://gateway.test/api', withCredentials: false }));
      expect(sdk.I18nSDK).toHaveBeenCalledWith(expect.anything(), { cacheTtlMs: 0 });
    });
  } finally { if (previous === undefined) delete process.env.OPTIMUS_GATEWAY_URL; else process.env.OPTIMUS_GATEWAY_URL = previous; }
});
