const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createShell } = require('../dist/runtime');
const http = require('../dist/providers/http');
const storage = require('../dist/providers/storage');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
function setup(factories = {}, bindings = {}) {
  const modules = Object.fromEntries(Object.keys(factories).map(key => [key, { key, target: 'node', enabled: true, entry: 'http://test/mf-manifest.json', expose: './sdk' }]));
  return { bootstrap: { appId: 'test', target: 'node', shell: 'shell', modules, bindings }, loadModule: async definition => factories[definition.key], host: {} };
}
function memory() {
  const map = new Map();
  return { get length() { return map.size; }, key: index => [...map.keys()][index] ?? null, getItem: key => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: key => map.delete(key) };
}
test('minimal/empty scopes do not require HTTP/storage/Auth; failed factory retries and instances are scoped', async () => {
  let attempts = 0;
  const options = setup({ domain: { createSdk() { if (++attempts === 1) throw new Error('transient'); return { ok: true }; } } }, { domain: 'domain' });
  const shell = await createShell(options);
  await assert.rejects(shell.getSdk('platform.storage'), /missing/);
  await assert.rejects(shell.getSdk('domain'), /transient/);
  const [a, b] = await Promise.all([shell.getSdk('domain'), shell.getSdk('domain')]);
  assert.equal(a, b); assert.equal(attempts, 2);
  const other = await createShell(options); assert.notEqual(await other.getSdk('domain'), a);
  await Promise.all([shell.dispose(), other.dispose()]);
  await assert.rejects(shell.getSdk('domain'), /closed/);
});
test('hung factory times out; late result is disposed and cannot delete a successful retry', async () => {
  let finish, count = 0, disposed = 0;
  const options = setup({ domain: { createSdk() { return ++count === 1 ? new Promise(resolve => { finish = resolve; }) : { version: 2 }; } } }, { domain: 'domain' });
  const shell = await createShell({ ...options, loadTimeoutMs: 20 });
  await assert.rejects(shell.getSdk('domain'), /timed out/);
  const current = await shell.getSdk('domain');
  finish({ dispose() { disposed++; } }); await wait(0);
  assert.equal(disposed, 1); assert.equal(await shell.getSdk('domain'), current);
  await shell.dispose();
});
test('close does not wait forever for pending factory and disposal is idempotent', async () => {
  let finish, disposed = 0;
  const shell = await createShell(setup({ domain: { createSdk: () => new Promise(resolve => { finish = resolve; }) } }, { domain: 'domain' }));
  const pending = shell.getSdk('domain'); const rejection = assert.rejects(pending, /closed/);
  await wait(0); await shell.dispose(); await shell.dispose(); await rejection;
  finish({ dispose() { disposed++; } }); await wait(0); assert.equal(disposed, 1);
});
test('user cache clears before storage is released; public/other user/app scopes survive, stale views reject', async () => {
  const area = memory();
  const options = setup({ storage, domain: { createSdk: ({ storage }) => storage } }, { 'platform.storage': 'storage', domain: 'domain' });
  const make = (appId, userId) => createShell({ ...options, bootstrap: { ...options.bootstrap, appId }, host: { storageArea: area, subject: { realmKey: 'public', userId } } });
  const alice = await make('a', 'alice'), bob = await make('a', 'bob'), other = await make('b', 'alice');
  const a = await alice.getSdk('domain'), b = await bob.getSdk('domain'), o = await other.getSdk('domain');
  a.set('public', false); a.forUser().set('draft', 0); b.forUser().set('draft', 'bob'); o.forUser().set('draft', 'other');
  assert.equal(a.get('public'), false); assert.equal(a.forUser().get('draft'), 0);
  a.set('empty', ''); assert.equal(a.get('empty'), ''); a.set('expired', 'gone', 0); assert.equal(a.get('expired'), null);
  await alice.dispose({ forgetUser: true }); assert.throws(() => a.get('public'), /closed/);
  const again = await make('a', 'alice'), restored = await again.getSdk('domain');
  assert.equal(restored.forUser().get('draft'), null); assert.equal(restored.get('public'), false);
  assert.equal(b.forUser().get('draft'), 'bob'); assert.equal(o.forUser().get('draft'), 'other');
  await Promise.all([bob.dispose(), other.dispose(), again.dispose()]);
});
test('HTTP views isolate cookies, preserve status, reject escaping paths and never retry writes', async () => {
  const calls = [];
  const service = http.createSdk({ apiBaseUrl: 'https://core.example/api', fetch: async (url, options) => { calls.push({ url: String(url), ...options }); return new Response(JSON.stringify({ msg: 'denied' }), { status: 401 }); } });
  await assert.rejects(service.forContext().get('/i18n/public'), { status: 401 });
  await assert.rejects(service.forContext({ headers: { Cookie: 'test-cookie' } }).post('/write', {}), { status: 401 });
  assert.equal(calls.length, 2); assert.equal(calls[0].credentials, 'omit'); assert.equal(calls[0].headers.Cookie, undefined);
  assert.equal(calls[1].headers.Cookie, 'test-cookie');
  const plainError = http.createSdk({ apiBaseUrl: 'https://core.example/api', fetch: async () => new Response('upstream down', { status: 503 }) });
  await assert.rejects(plainError.forContext().get('/read'), { status: 503 }); plainError.dispose();
  await assert.rejects(service.forContext().get('/../private'), /escapes/);
  service.dispose(); await assert.rejects(service.forContext().get('/read'), /closed/);
});
test('storage is explicit and reports unavailable adapters instead of false success', () => {
  const service = storage.createSdk({ appId: 'node' });
  assert.throws(() => service.scope('x').get('y'), /No storage adapter/);
});

test('Mosaic generation initializes native infrastructure only and preserves stored user state on rollback', async () => {
  const { getOfficialSdk } = require('../dist/bootstrap');
  const area = memory(), requests = [], loads = [];
  const parts = { http, storage, auth: { createSdk: ({ http, storage, options }) => ({ http, storage, options }) },
    navigation: { createSdk: ({ http }) => http },
    optional: { createSdk: () => assert.fail('Unused providers must remain lazy') } };
  async function start(generation, prefix) {
    const names = generation === 'mosaic'
      ? ['mosaic.http', 'mosaic.storage', 'mosaic.auth', 'mosaic.navigation', 'mosaic.commerce.buyer']
      : ['platform.http', 'platform.storage', 'auth.client', 'platform.navigation', 'commerce.buyer'];
    const options = setup(parts, Object.fromEntries(names.map((name, i) => [name, Object.keys(parts)[i]])));
    options.bootstrap.generation = generation;
    options.host = {
      apiBaseUrl: 'https://core.example/api',
      fetch: async (url, init) => {
        requests.push([String(url), init.headers.Cookie]);
        return Response.json({ code: 200 });
      },
      storageArea: area, subject: { realmKey: 'realm', userId: 'buyer' },
      httpPolicies: { [names[2]]: { headers: { Cookie: 'test-cookie' } }, [names[3]]: { headers: { Cookie: 'unexpected' } } },
      capabilityOptions: { [names[2]]: { realmKey: prefix } },
    };
    const shell = await createShell({ ...options, loadModule: definition => {
      loads.push([generation, definition.key]); return options.loadModule(definition);
    } });
    return { shell, bootstrap: options.bootstrap };
  }
  const modern = await start('mosaic', 'mosaic');
  assert.deepEqual(loads, [['mosaic', 'http'], ['mosaic', 'storage']]);
  await assert.rejects(modern.shell.getSdk('auth.client'), /missing/);
  const modernAuth = await getOfficialSdk(modern.shell, modern.bootstrap, 'mosaic.auth');
  assert.deepEqual(modernAuth.options, { realmKey: 'mosaic' });
  modernAuth.storage.forUser().set('draft', 'survives rollback');
  await modernAuth.http.get('/auth');
  await (await getOfficialSdk(modern.shell, modern.bootstrap, 'mosaic.navigation')).get('/site-links');
  assert.deepEqual(requests, [
    ['https://core.example/api/auth','test-cookie'],
    ['https://core.example/api/site-links',undefined],
  ]);
  await modern.shell.dispose();

  const legacy = await start('legacy', 'legacy');
  const legacyAuth = await getOfficialSdk(legacy.shell, legacy.bootstrap, 'mosaic.auth');
  assert.deepEqual(legacyAuth.options, { realmKey: 'legacy' });
  assert.equal(legacyAuth.storage.forUser().get('draft'), 'survives rollback');
  await legacy.shell.dispose({ forgetUser: true });
  const resumed = await start('mosaic', 'mosaic');
  assert.equal((await getOfficialSdk(resumed.shell, resumed.bootstrap, 'mosaic.auth')).storage.forUser().get('draft'), null);
  await resumed.shell.dispose();
});
