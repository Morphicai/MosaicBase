import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { createServerAuthClient } from '@optimus/auth-sdk';
import ProfileClient, { type ProfileUser } from './ProfileClient';

export const dynamic = 'force-dynamic';

export default async function ProfilePage() {
  const requestHeaders = await headers();
  const realmKey = process.env.NEXT_PUBLIC_OPTIMUS_AUTH_REALM_KEY || 'default-client';
  const gateway = (process.env.OPTIMUS_GATEWAY_URL || process.env.OPTIMUS_API_URL || 'http://localhost:8084')
    .replace(/\/api\/?$/, '').replace(/\/$/, '');
  const auth = createServerAuthClient({ apiBaseUrl: gateway + '/api', realmKey, requestHeaders });
  const session = await auth.getUser();
  if (session.error) return <main className="mx-auto max-w-3xl px-6 py-16" role="alert">Authentication is temporarily unavailable. Refresh to try again.</main>;
  if (!session.data.user) redirect('/auth?redirect=/profile');

  const cookie = requestHeaders.get('cookie') || '';
  let profile: ProfileUser = session.data.user as ProfileUser;
  try {
    const response = await fetch(gateway + '/api/client-user/profile', {
      headers: { Cookie: cookie }, cache: 'no-store', signal: AbortSignal.timeout(5000),
    });
    const body = await response.json();
    if (response.ok && body?.code === 200 && String(body.data?.userId) === String(session.data.user.userId)) profile = body.data;
  } catch { /* The verified session summary still gives a safe initial view. */ }

  return <ProfileClient initialUser={profile} />;
}
