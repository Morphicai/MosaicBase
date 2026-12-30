import type { FactoryContext, NavigationContext, NavigationHostV2 } from '../contracts';
import { createNavigation, createNavigationV2 } from '../navigation';

export function createSdk({ http, options, target, signal, contractMajor = 1 }: FactoryContext) {
  if (!http) throw new Error('Navigation requires the Shell HTTP capability');
  const assign = target === 'browser' ? (href: string) => {
    signal.throwIfAborted();
    location.assign(href);
  } : undefined;
  const read: Parameters<typeof createNavigation>[0] = query =>
    http.get('/public/site-links?' + query, { timeout: 3000, redirect: 'error' });
  const host = options as NavigationHostV2 | undefined;
  if (contractMajor === 2) return createNavigationV2(read, host?.version === 2 ? host.mount : undefined, assign);
  if (contractMajor === 1 && host?.version !== 2) return createNavigation(read, options as NavigationContext | undefined, assign);
  throw new Error('Unsupported navigation contract');
}
