import { cmsText, resolvePortalText } from '../cms-text';
import { uiText } from '../ui-text';
const load = jest.fn();
jest.mock('../../platform/server', () => ({ withPublicSdk: async (_key: string, read: (sdk: unknown) => unknown) => read({ load: (...args: unknown[]) => load(...args) }) }));
it('uses relative keys and the requested locale through the selected SDK', async () => {
  load.mockResolvedValue({ 'blog.searchPlaceholder': 'CMS English' });
  expect(resolvePortalText(await cmsText('en-US'), uiText('en-US')).searchPlaceholder).toBe('CMS English');
  expect(load).toHaveBeenCalledWith('portal', 'en-US');
});
it('preserves an unknown target language for the SDK validation', async () => {
  load.mockResolvedValue({}); await cmsText('ja-JP'); expect(load).toHaveBeenCalledWith('portal', 'ja-JP');
});
it('preserves built-in copy after a capability failure', async () => {
  load.mockRejectedValue(new Error('offline'));
  expect(resolvePortalText(await cmsText('en-US'), uiText('en-US')).searchPlaceholder).toBe(uiText('en-US').searchPlaceholder);
});
