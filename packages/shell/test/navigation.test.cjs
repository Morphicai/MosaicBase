const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createShell } = require('../dist/runtime');
const { createNavigation } = require('../dist/navigation');

test('Shell isolates local and global links, batches identical requests and reloads after a publication', async () => {
  const calls = [];
  const mount = { origin: 'https://store.test', prefix: '/mall', original: '/shop' };
  const target = 'node';
  const shell = await createShell({
    bootstrap: { target, appId: 'demo', shell: 'shell', bindings: { 'platform.http': 'http', 'platform.navigation': 'navigation' },
      modules: Object.fromEntries(['http', 'navigation'].map(key => [key, { key, target, enabled: true }])) },
    loadModule: async ({ key }) => require('../dist/providers/' + key),
    host: { apiBaseUrl: 'https://core.test/api', capabilityOptions: { 'platform.navigation': mount },
      fetch: async (url, init) => {
        assert.equal(url.pathname, '/api/public/site-links');
        assert.equal(init.credentials, 'omit');
        assert.equal(init.redirect, 'error');
        const paths = JSON.parse(url.searchParams.get('paths'));
        calls.push(paths);
        const local = url.searchParams.has('prefix');
        if (local) for (const [key, value] of Object.entries(mount)) assert.equal(url.searchParams.get(key), value);
        return Response.json({ code: 200, data: paths.map(p => local ? 'https://store.test/mall' + p.slice(5) :
          p === '/' ? 'https://main.test/' : null) });
      } },
  });
  const sdk = await shell.getSdk('platform.navigation');
  assert.deepEqual(await Promise.all([sdk.href('/'), sdk.hrefs(['/', '/missing']), sdk.hrefs(['/', '/orders'], { local: true })]),
    ['https://main.test/', ['https://main.test/', null], ['https://store.test/mall', 'https://store.test/mall/orders']]);
  assert.deepEqual(calls, [['/', '/missing'], ['/shop', '/shop/orders']]);
  assert.equal(await sdk.go('/'), false);
  await sdk.href('/');
  assert.equal(calls.length, 3);
  await shell.dispose();
  await assert.rejects(sdk.href('/'));
});

test('batch bounds, unavailable links, isolation and browser navigation', async () => {
  const calls = [], visits = [];
  const sdk = createNavigation(async query => {
    const paths = JSON.parse(query.get('paths'));
    assert.ok(paths.length <= 50 && query.get('paths').length <= 6000);
    assert.equal(query.get('primaryRoot'), '/docs');
    calls.push(paths);
    return { code: 200, data: paths.map(p => p === '/docs/unavailable' ? null : p) };
  }, { primaryRoot: '/docs' }, href => visits.push(href));
  const local = { local: true };
  const paths = Array.from({length: 102}, (_, i) => '/' + i);
  assert.deepEqual(await sdk.hrefs(paths, local), paths.map(p => '/docs' + p));
  assert.equal(calls.length, 3);
  assert.equal(await sdk.go('/unavailable', local), false);
  assert.equal(await sdk.go('/42', local), true);
  assert.deepEqual(visits, ['/docs/42']);
  const missing = createNavigation(async () => { throw new Error('offline'); });
  assert.equal(await missing.href('/', local), null);
  await assert.rejects(missing.href('/'), /offline/);
  await assert.rejects(missing.href('/'), /offline/);
});

test('rejects private inputs before transport and refuses a changed destination for local links', async () => {
  let calls = 0;
  const read = async () => {
    calls++;
    return { code: 200, data: ['https://example.test/other'] };
  };
  const sdk = createNavigation(read, { origin: 'https://example.test', prefix: '/mall', original: '/shop' });
  const privatePaths = ['/auth/callback', '/shop?token=private', '/api/internal', '/shop#access_token=private', '//other.site'];
  assert.deepEqual(await sdk.hrefs(privatePaths), privatePaths.map(() => null));
  assert.equal(calls, 0);
  await assert.rejects(sdk.href('/orders', { local: true }), /Invalid portal link/);
  await assert.rejects(createNavigation(read, { primaryRoot: '/shop' }).href('/orders', { local: true }), /Invalid portal link/);
});
