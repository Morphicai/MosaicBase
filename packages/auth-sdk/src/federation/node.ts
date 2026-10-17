import type { FactoryContext } from '@mosaic-base/shell';
import { createServerAuthClient } from '../server';
import { authOptions } from './options';
import { createHttpAuthTransport } from './transport';
export function createSdk({ http, signal, options }: FactoryContext) {
  if (!http) throw new Error('auth.client requires platform.http');
  return createServerAuthClient({ realmKey: authOptions(options).realmKey, transport: createHttpAuthTransport(http, signal) });
}
export { renewServerSession } from '../server-session';
