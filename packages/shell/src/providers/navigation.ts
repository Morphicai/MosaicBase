import type { FactoryContext, NavigationContext } from '../contracts';
import { createNavigation } from '../navigation';

export function createSdk({ http, options, target, signal }: FactoryContext) {
  if (!http) throw new Error('Navigation requires platform.http');
  return createNavigation(
    query => http.get('/public/site-links?' + query, { timeout: 3000, redirect: 'error' }),
    options as NavigationContext | undefined,
    target === 'browser' ? href => {
      signal.throwIfAborted();
      location.assign(href);
    } : undefined,
  );
}
