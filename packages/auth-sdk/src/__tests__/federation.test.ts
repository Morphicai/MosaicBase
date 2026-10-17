import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHttpAuthTransport } from '../federation/transport';
import { createSdk } from '../federation/node';
import { createAuthClient } from '../client';
import { renewServerSession } from '../server-session';
import type { HttpClient } from '@mosaic-base/shell';

test('MF Auth uses selected HTTP and never retries a rejected write', async () => {
  const calls: string[] = [];
  const http = {
    get: async (path: string) => { calls.push(path); return { code: 200, data: { authenticated: false, user: null, realmKey: null } }; },
    post: async (path: string) => { calls.push(path); throw Object.assign(new Error('denied'), { status: 401 }); },
  } as unknown as HttpClient;
  const signal = new AbortController().signal;
  const transport = createHttpAuthTransport(http, signal);
  const client = createAuthClient({ realmKey: 'shop', transport });
  assert.equal((await client.signOut()).error?.status, 401);
  assert.deepEqual(calls, ['/auth/session/logout']);
  const server = createSdk({ appId: 'shop', target: 'node', signal, http, options: { realmKey: 'shop' } });
  assert.equal((await server.getUser()).data?.user, null);
  assert.equal('signOut' in server, false);
  server.dispose();
  assert.equal((await server.getUser()).error?.code, 'invalid_response');
});

test('retired Auth ignores late reads/config and prevents further transport calls', async () => {
  let done!: (value: any) => void, calls = 0, notifications = 0;
  const client = createAuthClient({ realmKey: 'shop', transport: { request: () => {
    calls++; return new Promise(resolve => { done = resolve; });
  } } });
  client.onAuthStateChange(() => { notifications++; });
  const pending = client.getUser(); client.dispose();
  done({ data: { authenticated: true, user: { userId: 'old' }, realmKey: 'shop' }, error: null });
  assert.equal((await pending).error?.code, 'invalid_response');
  assert.equal((await client.getConfig()).error?.code, 'invalid_response');
  assert.equal(calls, 1); assert.equal(notifications, 1);
  assert.throws(() => client.getState(), /disposed/);
});

test('SSR renewal is request-scoped, forwards both cookies and updates this request only', async () => {
  const calls: Array<{ cookie: string | null; method?: string }> = [];
  const fetcher: typeof fetch = async (url, init) => {
    const cookie = new Headers(init?.headers).get('cookie'); calls.push({ cookie, method: init?.method });
    const response = new Response(JSON.stringify({ code: 200, data: String(url).endsWith('/refresh') ? null : { authenticated: false } }));
    if (String(url).endsWith('/refresh')) {
      const user = cookie?.includes('=A') ? 'A' : 'B';
      response.headers.append('set-cookie', `clientAccessToken=new-${user}; Path=/; HttpOnly; SameSite=Lax`);
      response.headers.append('set-cookie', `clientRefreshToken=next-${user}; Path=/; HttpOnly; SameSite=Lax`);
    }
    return response;
  };
  const headers = new Headers({ cookie: 'clientAccessToken=expired; clientRefreshToken=A; pref=light' });
  const [a, b, anonymous] = await Promise.all([
    renewServerSession({ apiBaseUrl: 'https://core.test/api', requestHeaders: headers, fetch: fetcher }),
    renewServerSession({ apiBaseUrl: 'https://core.test/api', requestHeaders: new Headers({ cookie: 'clientRefreshToken=B' }), fetch: fetcher }),
    renewServerSession({ apiBaseUrl: 'https://core.test/api', requestHeaders: new Headers(), fetch: fetcher }),
  ]);
  assert.equal(a.setCookies.length, 2); assert.equal(b.setCookies.length, 2);
  assert.equal(a.requestHeaders.get('cookie'), 'clientAccessToken=new-A; clientRefreshToken=next-A; pref=light');
  assert.equal(b.requestHeaders.get('cookie'), 'clientRefreshToken=next-B; clientAccessToken=new-B');
  assert.equal(headers.get('cookie'), 'clientAccessToken=expired; clientRefreshToken=A; pref=light');
  assert.equal(anonymous.requestHeaders.get('cookie'), null); assert.equal(calls.length, 3);
});

test('SSR refresh rejection keeps deletion headers; healthy or unavailable session is not refreshed', async () => {
  for (const status of ['authenticated', 'unavailable', 'expired']) {
    const calls: string[] = [];
    const result = await renewServerSession({ apiBaseUrl: 'https://core.test/api', requestHeaders: new Headers({ cookie: 'clientAccessToken=old; clientRefreshToken=old' }), fetch: async (url) => {
      calls.push(String(url));
      if (String(url).endsWith('/refresh')) return new Response(JSON.stringify({ code: 401 }), { headers: { 'set-cookie': 'clientRefreshToken=; Max-Age=0; Path=/' } });
      return new Response(JSON.stringify({ code: status === 'unavailable' ? 503 : 200, data: { authenticated: status === 'authenticated' } }));
    } });
    assert.equal(calls.length, status === 'expired' ? 2 : 1);
    assert.equal(result.setCookies.length, status === 'expired' ? 1 : 0);
  }
});
