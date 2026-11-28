import type { FactoryContext, LocaleSnapshot } from '../contracts';
import type { BrowserLocaleHost } from '../locale';

export async function createSdk({ target, options }: FactoryContext) {
  if (target === 'node') {
    const snapshot = options as LocaleSnapshot | undefined;
    if (!snapshot || typeof snapshot.locale !== 'string' || !Array.isArray(snapshot.supportedLocales)) {
      throw new Error('Locale capability requires a request snapshot');
    }
    const selected = snapshot.locale, supported = [...snapshot.supportedLocales];
    return { getLocale: () => selected, getSupportedLocales: () => [...supported] };
  }
  const host = options as BrowserLocaleHost | undefined;
  if (!host || typeof host.initialize !== 'function') throw new Error('Locale capability requires a browser host');
  await host.initialize();
  const subscriptions = new Set<() => void>();
  return {
    getLocale: () => host.getLocale(),
    getSupportedLocales: () => host.getSupportedLocales(),
    setLocale: (locale: string) => host.setLocale(locale),
    subscribe(listener: (locale: string) => void) {
      const unsubscribe = host.subscribe(locale => listener(locale));
      const remove = () => { unsubscribe(); subscriptions.delete(remove); };
      subscriptions.add(remove);
      return remove;
    },
    dispose() { for (const remove of subscriptions) remove(); },
  };
}
