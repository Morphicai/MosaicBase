import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createAuthClient } = require('../packages/auth-sdk/dist/client.js');
const user = { userId: 'repro-user', username: 'sample' };
let invalidate;
let resolveOld;
let requests = 0;

const client = createAuthClient({
  realmKey: 'shop',
  initialState: { status: 'authenticated', user, realmKey: 'shop' },
  invalidation: {
    publish() {},
    subscribe(listener) { invalidate = listener; return () => {}; },
  },
  transport: {
    request() {
      requests += 1;
      if (requests === 1) return new Promise(resolve => { resolveOld = resolve; });
      return Promise.resolve({ data: { authenticated: false, user: null, realmKey: null }, error: null });
    },
  },
});

try {
  const oldRead = client.getUser();
  invalidate();
  resolveOld({ data: { authenticated: true, user, realmKey: 'shop' }, error: null });
  await oldRead;
  await new Promise(resolve => setImmediate(resolve));
  console.log(JSON.stringify({ requests, status: client.getState().status, userRemains: !!client.getState().user }));
  assert.equal(requests, 2, 'The invalidation signal must start a fresh platform read');
  assert.equal(client.getState().status, 'anonymous', 'The old authenticated response must not restore the session');
} finally {
  client.dispose();
}
