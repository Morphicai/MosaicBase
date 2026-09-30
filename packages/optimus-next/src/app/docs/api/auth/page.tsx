import Link from 'next/link';

const endpoints = [
  ['GET', '/api/auth/realms/:realmKey/public-config', 'Discover the enabled Google and password methods.'],
  ['POST', '/api/auth/realms/:realmKey/begin', 'Begin a connection-bound login transaction.'],
  ['POST', '/api/auth/transactions/:transactionId/complete', 'Complete a password transaction.'],
  ['GET', '/api/auth/callback', 'Fixed Google authorization-code callback.'],
  ['POST', '/api/auth/realms/:realmKey/connections/:connectionKey/register', 'Register when the password Policy allows it.'],
  ['GET', '/api/auth/session', 'Read the verified platform user or an explicit anonymous state.'],
  ['POST', '/api/auth/session/refresh', 'Rotate HttpOnly session Cookies.'],
  ['POST', '/api/auth/session/logout', 'Revoke the session and clear Cookies.'],
] as const;

export default function AuthApiPage() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-12 text-slate-900 dark:text-slate-100">
      <p className="text-sm font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">Authentication API</p>
      <h1 className="mt-3 text-3xl font-semibold">C-end authentication</h1>
      <p className="mt-4 text-slate-600 dark:text-slate-300">
        Use <code>@optimus/auth-sdk</code> for a custom interface or <code>@optimus/auth-ui</code> for a ready-made panel.
        The platform owns Google OIDC verification and keeps its session in HttpOnly Cookies.
      </p>
      <pre className="mt-8 overflow-x-auto rounded-xl bg-slate-900 p-5 text-sm text-slate-100">{`import { createBrowserAuthClient } from '@optimus/auth-sdk';
const auth = createBrowserAuthClient({ apiBaseUrl: '/api', realmKey: 'default-client' });
const { data: config } = await auth.getConfig();
const google = config?.methods.find(method => method.kind === 'google');
if (google) {
  const { data } = await auth.beginRedirect({ kind: 'google', connectionKey: google.connectionKey });
  if (data) window.location.assign(data.authorizationUrl);
}`}</pre>
      <h2 className="mt-10 text-xl font-semibold">Platform endpoints</h2>
      <div className="mt-4 divide-y divide-slate-200 dark:divide-slate-700 border-y border-slate-200 dark:border-slate-700">
        {endpoints.map(([method, path, description]) => (
          <div key={path} className="grid gap-2 py-4 md:grid-cols-[4rem_1fr]">
            <strong className="text-sm text-blue-700 dark:text-blue-300">{method}</strong>
            <div><code className="break-all text-sm">{path}</code><p className="mt-1 text-sm text-slate-600 dark:text-slate-300">{description}</p></div>
          </div>
        ))}
      </div>
      <p className="mt-8 text-sm text-slate-600 dark:text-slate-300">
        Current methods come from the Realm configuration. <Link href="/auth" className="underline">Open the sign-in page</Link>.
      </p>
    </main>
  );
}
