import type { FactoryContext } from '@mosaic-base/shell';
import { createBrowserAuthClient } from '../browser';
import { authOptions } from './options';
import { createHttpAuthTransport } from './transport';
export function createSdk({ http, signal, options }: FactoryContext) {
  if (!http) throw new Error('auth.client requires platform.http');
  return createBrowserAuthClient({ ...authOptions(options), transport: createHttpAuthTransport(http, signal) });
}
export { createAuthShellHost } from './session-host';
