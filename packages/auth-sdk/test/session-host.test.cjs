const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createAuthShellHost } = require('../dist/federation/session-host');
const { createAuthClient } = require('../dist/client');
const { createShell } = require('../../shell/dist/runtime');
const { createSdk: storageFactory } = require('../../shell/dist/providers/storage');
const tick = () => new Promise(resolve => setImmediate(resolve));

test('identity transitions retire SDKs, clear only old app/user, and preserve same-user/public caches', async () => {
  let userId = null, unavailable = false, ready, pending = 0;
  const failures = [];
  const values = new Map(), channels = new Set();
  const area = { get length() { return values.size; }, key: i => [...values.keys()][i] ?? null,
    getItem: k => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: k => values.delete(k) };
  const bootstrap = { appId: 'one', target: 'browser', shell: 'shell', modules: {}, bindings: { 'platform.storage': 'storage', 'auth.client': 'auth' } };
  for (const key of ['storage', 'auth']) bootstrap.modules[key] = { key, target: 'browser', entry: 'fixture', expose: './sdk', enabled: true };
  const make = (subject, appId = 'one') => createShell({ bootstrap: { ...bootstrap, appId }, host: { storageArea: area, subject }, loadModule: async definition => definition.key === 'storage' ? { createSdk: storageFactory } : { createSdk: () => {
    let listener;
    const channel = { publish() {}, subscribe(fn) { listener = fn; channels.add(fn); return () => channels.delete(fn); }, close() { channels.delete(listener); } };
    return createAuthClient({ realmKey: 'shop', invalidation: channel, transport: { request: async request => unavailable ? { data: null, error: { code: 'service_error', message: 'unavailable', status: 503, retryable: true } } : ({ error: null, data: request.path.endsWith('/refresh') ? null : { authenticated: !!userId, user: userId ? { userId } : null, realmKey: 'shop' } }) } });
  } } });
  const host = createAuthShellHost({ realmKey: 'shop', start: make, onReady: (shell, auth) => { ready = { shell, auth }; }, onPending: () => { pending++; }, onError: error => { failures.push(error.message); } });
  const settle = async () => { for (let i = 0; i < 12; i++) await tick(); };
  await host.start(); await settle();
  const pref = (await ready.shell.getSdk('platform.storage')).scope('demo'); pref.set('theme', 'dark');
  userId = 'A'; await ready.auth.getUser(); await settle();
  const a = ready, kvA = (await a.shell.getSdk('platform.storage')).scope('demo').forUser(); kvA.set('draft', 'A-private');
  const other = await make({ realmKey: 'shop', userId: 'A' }, 'two');
  (await other.getSdk('platform.storage')).scope('demo').forUser().set('draft', 'other-app');
  unavailable = true; await a.auth.getUser(); await settle();
  assert.equal(ready.shell, a.shell); assert.equal(kvA.get('draft'), 'A-private');
  assert(failures.some(message => message.includes('unavailable')));
  unavailable = false; await a.auth.getUser(); await settle(); assert.equal(ready.shell, a.shell);
  await a.auth.refreshSession(); await settle(); assert.equal(ready.shell, a.shell); assert.equal(kvA.get('draft'), 'A-private');
  await host.restart(); await settle(); assert.notEqual(ready.shell, a.shell);
  assert.equal((await ready.shell.getSdk('platform.storage')).scope('demo').forUser().get('draft'), 'A-private');
  assert.throws(() => a.auth.getState(), /disposed/);
  userId = 'B'; await ready.auth.getUser(); await settle();
  const b = ready, kvB = (await b.shell.getSdk('platform.storage')).scope('demo');
  assert.equal(kvB.get('theme'), 'dark'); assert.equal(kvB.forUser().get('draft'), null);
  assert(![...values.values()].some(v => v.includes('A-private')));
  assert([...values.values()].some(v => v.includes('other-app')));
  kvB.forUser().set('draft', 'B-private');
  userId = null; for (const invalidate of [...channels]) invalidate(); await settle();
  assert.equal(ready.auth.getState().status, 'anonymous');
  assert(![...values.values()].some(v => v.includes('B-private')));
  assert.throws(() => kvB.get('theme'), /closed/);
  await host.dispose(); await other.dispose(); assert.equal(channels.size, 0); assert(pending > 0);
});

test('ending while a new Shell is loading disposes the late instance without mounting it', async () => {
  let complete, disposed = 0, mounted = 0;
  const host = createAuthShellHost({ realmKey: 'shop', start: () => new Promise(resolve => { complete = resolve; }),
    onReady: () => mounted++, onPending() {}, onError: error => { throw error; } });
  const starting = host.start(); await tick(); const ending = host.dispose();
  complete({ dispose: async () => { disposed++; } }); await starting; await ending;
  assert.equal(disposed, 1); assert.equal(mounted, 0);
});
