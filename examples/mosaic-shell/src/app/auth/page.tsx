import { headers } from 'next/headers';
import { readAuthPage } from '../../server';
import { AuthEntry } from './auth-entry';

export const dynamic = 'force-dynamic';
export default async function AuthPage() {
  const props = await readAuthPage(new Headers(await headers()));
  return <main><a href="/">Public messages</a><h1>Mosaic Shell · Auth MF</h1>
    <AuthEntry {...props} />
  </main>;
}
